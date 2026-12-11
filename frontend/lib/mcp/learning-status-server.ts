import "server-only";

import { createAdminClient } from "@/lib/db/server";
import type { Item, View } from "@/type";
import { toMemoryState, type ItemMemoryState } from "@/lib/playground/memory";
import { summarizeMcpLearningStatus, type McpLearningStatus } from "./learning-status";

const ROOM_BATCH = 24;
const PAGE_SIZE = 500;
const MAX_ROWS = 60_000;
type RoomRow = { id: string; items: Item[] };

/** Internal only: userId is the verified MCP principal, never tool input.
 * OAuth JWTs are not Supabase sessions, so the service role must explicitly
 * enforce both the room visibility boundary and the user_id memory filter. */
export async function loadMcpLearningStatuses(
    userId: string,
    ids: readonly string[],
    view: View,
): Promise<Map<string, McpLearningStatus>> {
    const result = new Map<string, McpLearningStatus>();
    if (!ids.length) return result;
    const supabase = await createAdminClient();
    const roomIds = [...new Set(ids)];
    const now = Date.now();
    let rowsRead = 0;
    for (let start = 0; start < roomIds.length; start += ROOM_BATCH) {
        const batch = roomIds.slice(start, start + ROOM_BATCH);
        const query = supabase.from("rooms").select("id, items:room_item_data").in("id", batch);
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
            if (rowsRead > MAX_ROWS) throw new Error("MCP learning status row limit exceeded");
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
            if (!Array.isArray(room.items) || room.items.some(item => !item || typeof item.id !== "string")) {
                throw new Error("MCP learning status item lookup failed");
            }
            result.set(room.id, summarizeMcpLearningStatus(room.id, room.items,
                byRoom.get(room.id) ?? new Map(), now));
        }
    }
    return result;
}
