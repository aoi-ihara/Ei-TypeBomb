import { serverError } from "@/lib/server-console";
import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/db/server";
import { getMemoryAuthStatus } from "@/lib/auth/memory-session";
import { toMemoryState, type ItemMemoryState } from "@/lib/playground/memory";
import { UUID } from "@/lib/playground/memory-sync-format";
import {
    buildRoomMasteryFromIds,
    type RoomMastery,
} from "@/lib/playground/room-mastery";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const MAX_ROOMS = 24;
const PAGE_SIZE = 500;
const MAX_ROWS = 24_000;
const response = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers });

export async function POST(request: Request) {
    try {
        const body: unknown = await request.json().catch(() => null);
        if (!body || typeof body !== "object" || !("roomIds" in body))
            return response({}, 400);
        const ids = body.roomIds;
        if (
            !Array.isArray(ids) ||
            !ids.length ||
            ids.length > MAX_ROOMS ||
            !ids.every((id) => typeof id === "string" && UUID.test(id))
        )
            return response({}, 400);
        const roomIds: string[] = [
            ...new Set(ids.map((id: string) => id.toLowerCase())),
        ];

        // Guest learning is browser-local. Return public item IDs only, never
        // user memory, question text or private/unlisted room metadata.
        if ("publicItemsOnly" in body && body.publicItemsOnly === true) {
            const admin = await createAdminClient();
            const itemIdsByRoom: Record<string, string[]> = Object.create(null);
            // Read IDs directly from the normalized table; the inner join
            // checks public visibility on each page without assembling Q/A JSON.
            let cursor: { room_id: string; id: string } | undefined;
            let rowCount = 0;
            for (;;) {
                const query = admin
                    .from("items")
                    .select(
                        "room_id, id, source_item_id, rooms!inner(visibility)",
                    )
                    .in("room_id", roomIds)
                    .eq("rooms.visibility", "public")
                    .order("room_id")
                    .order("id")
                    .limit(PAGE_SIZE);
                const { data, error } = await (cursor
                    ? query.or(
                          `room_id.gt.${cursor.room_id},and(room_id.eq.${cursor.room_id},id.gt.${cursor.id})`,
                      )
                    : query);
                if (error || !data) {
                    serverError(
                        "Public mastery items unavailable",
                        error,
                        "DB",
                        "room.mastery_public_items",
                    );
                    return response({}, 503);
                }
                rowCount += data.length;
                if (rowCount > MAX_ROWS) return response({}, 503);
                for (const row of data) {
                    (itemIdsByRoom[row.room_id] ??= []).push(
                        row.source_item_id ?? row.id,
                    );
                }
                if (data.length < PAGE_SIZE) break;
                cursor = data[data.length - 1];
            }
            return response({ itemIdsByRoom });
        }

        const supabase = await createClient();
        const { userId, error: authError } =
            await getMemoryAuthStatus(supabase);
        if (authError) return response({}, authError.retryable ? 503 : 401);
        if (!userId) return response({}, 401);

        // Only the latest per-item state, using the authenticated RLS client.
        // The existing (user_id, room_id, id) primary key serves this lookup.
        const byRoom = new Map<string, Map<string, ItemMemoryState>>();
        let cursor: { room_id: string; id: string } | undefined;
        let rowCount = 0;
        for (;;) {
            const query = supabase
                .from("item_memory")
                .select(
                    "room_id, id, stability, difficulty, review_count, last_reviewed_at, answer_mode_stats",
                )
                .eq("user_id", userId)
                .in("room_id", roomIds)
                .order("room_id")
                .order("id")
                .limit(PAGE_SIZE);
            // Keyset pagination: deletions before the cursor cannot shift later rows.
            const { data, error } = await (cursor
                ? query.or(
                      `room_id.gt.${cursor.room_id},and(room_id.eq.${cursor.room_id},id.gt.${cursor.id})`,
                  )
                : query);
            if (error || !data) {
                serverError(
                    "Mastery memory lookup failed",
                    error,
                    "DB",
                    "room.mastery_memory",
                );
                return response({}, 503);
            }
            rowCount += data.length;
            if (rowCount > MAX_ROWS) return response({}, 503);
            for (const row of data) {
                const memories =
                    byRoom.get(row.room_id) ??
                    new Map<string, ItemMemoryState>();
                memories.set(
                    row.id,
                    toMemoryState({ ...row, user_id: userId }),
                );
                byRoom.set(row.room_id, memories);
            }
            if (data.length < PAGE_SIZE) break;
            cursor = data[data.length - 1];
        }
        const mastery: Record<string, RoomMastery> = {};
        if (byRoom.size) {
            // Same access boundary as the saved/profile lists. Public and
            // unlisted sets are readable; private sets are owner-only here.
            // The admin client is needed for room metadata, not personal memory.
            // Read normalized IDs directly, as in guest mode. Do not depend on
            // the computed-field migration or a refreshed PostgREST schema cache.
            const admin = await createAdminClient();
            const itemIdsByRoom = new Map<string, string[]>();
            let itemCursor: { room_id: string; id: string } | undefined;
            let itemCount = 0;
            for (;;) {
                const query = admin
                    .from("items")
                    .select(
                        "room_id, id, source_item_id, rooms!inner(visibility,user_id)",
                    )
                    .in("room_id", [...byRoom.keys()])
                    .or(
                        `visibility.in.(public,unlisted),user_id.eq.${userId}`,
                        { referencedTable: "rooms" },
                    )
                    .order("room_id")
                    .order("id")
                    .limit(PAGE_SIZE);
                const { data, error } = await (itemCursor
                    ? query.or(
                          `room_id.gt.${itemCursor.room_id},and(room_id.eq.${itemCursor.room_id},id.gt.${itemCursor.id})`,
                      )
                    : query);
                if (error || !data) {
                    serverError(
                        "Mastery item lookup failed",
                        error,
                        "DB",
                        "room.mastery_items",
                    );
                    return response({}, 503);
                }
                itemCount += data.length;
                if (itemCount > MAX_ROWS) return response({}, 503);
                for (const row of data) {
                    const ids = itemIdsByRoom.get(row.room_id) ?? [];
                    ids.push(row.source_item_id ?? row.id);
                    itemIdsByRoom.set(row.room_id, ids);
                }
                if (data.length < PAGE_SIZE) break;
                itemCursor = data[data.length - 1];
            }
            const now = Date.now();
            for (const [roomId, itemIds] of itemIdsByRoom) {
                const summary = buildRoomMasteryFromIds(
                    roomId,
                    itemIds,
                    byRoom.get(roomId)!,
                    now,
                );
                if (summary) mastery[roomId] = summary;
            }
        }
        return response({ userId, mastery });
    } catch (error) {
        serverError(
            "Mastery request failed",
            error,
            "REQ",
            "room.mastery_request",
        );
        return response({}, 503);
    }
}
