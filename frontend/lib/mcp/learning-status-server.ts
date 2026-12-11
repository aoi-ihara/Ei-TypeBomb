import "server-only";

import { createAdminClient } from "@/lib/db/server";
import type { Item, View } from "@/type";
import { toMemoryState, type ItemMemoryState } from "@/lib/playground/memory";
import { summarizeMcpLearningStatus, type McpLearningStatus } from "./learning-status";
import { reserveMcpLearningRead } from "./authorization-server/store";

const pendingUsers = new Set<string>();
const MAX_CONCURRENT_READS = 4;
export class McpLearningRateLimitError extends Error {
    constructor() { super("MCP learning status rate limit"); }
}

export class McpLearningRowLimitError extends Error {
    constructor() { super("MCP learning status row limit"); }
}

const ROOM_BATCH = 24;
const PAGE_SIZE = 500;
const MAX_ROWS = 12_800;
type RoomRow = { id: string; items: Item[] };

/** Internal only: userId is the verified MCP principal, never tool input.
 * OAuth JWTs are not Supabase sessions, so the service role must explicitly
 * enforce both the room visibility boundary and the user_id memory filter. */
export async function loadMcpLearningStatuses(
    userId: string,
    ids: readonly string[],
    view: View,
    snapshot?: { roomId: string; items: Item[] },
): Promise<Map<string, McpLearningStatus>> {
    if (!ids.length) return new Map();
    if (pendingUsers.has(userId) || pendingUsers.size >= MAX_CONCURRENT_READS) {
        throw new McpLearningRateLimitError();
    }
    pendingUsers.add(userId);
    try {
        if (!await reserveMcpLearningRead(userId)) throw new McpLearningRateLimitError();
        return await readStatuses(userId, ids, view, snapshot);
    } finally {
        pendingUsers.delete(userId);
    }
}

async function readStatuses(
    userId: string,
    ids: readonly string[],
    view: View,
    snapshot?: { roomId: string; items: Item[] },
): Promise<Map<string, McpLearningStatus>> {
    const result = new Map<string, McpLearningStatus>();
    if (!ids.length) return result;
    const supabase = await createAdminClient();
    const roomIds = [...new Set(ids)];
    const now = Date.now();
    let rowsRead = 0;
    for (let start = 0; start < roomIds.length; start += ROOM_BATCH) {
        const batch = roomIds.slice(start, start + ROOM_BATCH);
        const query = supabase.from("rooms").select(snapshot ? "id" : "id, items:room_item_data").in("id", batch);
        const { data: rooms, error: roomError } = await (view === "mine"
            ? query.eq("user_id", userId)
            : view === "recommended" ? query.eq("visibility", "public")
            : query.or(`visibility.in.(public,unlisted),user_id.eq.${userId}`))
            .returns<RoomRow[]>();
        if (roomError || !rooms) throw new Error("MCP learning status room lookup failed");
        const visibleIds = rooms.map(room => room.id);
        if (!visibleIds.length) continue;
        const byRoom = new Map<string, Map<string, ItemMemoryState>>();
        for (let offset = 0; ; offset += PAGE_SIZE) {
            const { data, error } = await supabase.from("item_memory")
                .select("user_id, room_id, id, stability, difficulty, review_count, last_reviewed_at, answer_mode_stats")
                .eq("user_id", userId).in("room_id", visibleIds)
                .order("room_id").order("id").range(offset, offset + PAGE_SIZE - 1);
            if (error || !data) throw new Error("MCP learning status memory lookup failed");
            rowsRead += data.length;
            if (rowsRead > MAX_ROWS) throw new McpLearningRowLimitError();
            for (const row of data) {
                if (row.user_id !== userId || !visibleIds.includes(row.room_id)) {
                    throw new Error("MCP learning status memory ownership mismatch");
                }
                const memories = byRoom.get(row.room_id) ?? new Map<string, ItemMemoryState>();
                memories.set(row.id, toMemoryState(row));
                byRoom.set(row.room_id, memories);
            }
            if (data.length < PAGE_SIZE) break;
        }
        for (const room of rooms) {
            // get_set already read its item snapshot; the query above only
            // rechecks ownership. Never aggregate a newer version of its items.
            const items = snapshot?.roomId === room.id ? snapshot.items : room.items;
            if (!Array.isArray(items) || items.some(item => !item || typeof item.id !== "string")) {
                throw new Error("MCP learning status item lookup failed");
            }
            result.set(room.id, summarizeMcpLearningStatus(room.id, items,
                byRoom.get(room.id) ?? new Map(), now));
        }
    }
    return result;
}
