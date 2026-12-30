import "server-only";

import { createAdminClient } from "@/lib/db/server";
import { serverError, serverLog } from "@/lib/server-console";
import type { Room } from "@/type";
import {
    getRoomOwnerProfile,
    getUsernamesByUserId,
} from "@/lib/profile/public-profiles";

const ROOM_LIST_FIELDS =
    "id, title, user_id, explanation, max_players, bomb_count, created_at, updated_at, item_count, link, game_duration, visibility";

type RoomListRow = {
    id: string;
    title: string;
    user_id: string;
    explanation: string;
    max_players: number;
    bomb_count: number | null;
    created_at: string;
    updated_at: string;
    item_count: number | null;
    link: string | null;
    game_duration: number | null;
    visibility: Room["visibility"];
};

const toRoomSummary = (row: RoomListRow): Room => ({
    id: row.id,
    title: row.title,
    explanation: row.explanation,
    maxPlayers: row.max_players,
    bombCount: row.bomb_count ?? null,
    gameDuration: row.game_duration ?? 20,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: [],
    itemCount: Number(row.item_count ?? 0),
    link: row.link ?? undefined,
    visibility: row.visibility,
});

/**
 * Read-only room-list queries with an explicit, already-verified user ID.
 * Keep these out of "use server" files: accepting an arbitrary user ID through
 * a client-callable server action would bypass the caller's ownership boundary.
 */
export const getOwnedRoomsForUser = async (
    userId: string,
): Promise<Room[] | null> => {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select(ROOM_LIST_FIELDS)
        .eq("user_id", userId);

    if (error || !data) {
        serverError(
            "failed to fetch user's rooms",
            error,
            "DB",
            "room_list.owned",
        );
        return null;
    }

    const profile = data.length ? await getRoomOwnerProfile(userId) : null;
    const rooms = data.map((row) => ({
        ...toRoomSummary(row),
        userId,
        ownerUsername: profile?.username,
    }));

    serverLog("DB", "rooms fetched", { count: rooms.length });
    return rooms;
};

export const getSavedRoomIdsForUser = async (
    userId: string,
): Promise<string[] | null> => {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("saved_rooms")
        .select("room_id")
        .eq("user_id", userId);

    if (error || !data) {
        serverError(
            "failed to load saved rooms",
            error,
            "DB",
            "room_list.saved_ids",
        );
        return null;
    }

    return data.map((row) => row.room_id);
};

/**
 * Fetch fresh summaries only for IDs saved by this verified viewer.
 * Unlike the shared public feed, this includes unlisted rooms but never
 * exposes another owner's private room (including after a visibility change).
 */
export const getSavedRoomsForUser = async (
    userId: string,
    savedRoomIds: readonly string[],
): Promise<Room[] | null> => {
    const supabase = await createAdminClient();
    const rows: RoomListRow[] = [];
    for (let offset = 0; offset < savedRoomIds.length; offset += 100) {
        const { data, error } = await supabase
            .from("rooms")
            .select(ROOM_LIST_FIELDS)
            .in("id", savedRoomIds.slice(offset, offset + 100))
            .or(`visibility.in.(public,unlisted),user_id.eq.${userId}`);
        if (error || !data) {
            serverError(
                "failed to load saved room summaries",
                error,
                "DB",
                "room_list.saved_summaries",
            );
            return null;
        }
        rows.push(
            ...data.filter(
                (row) =>
                    row.user_id === userId ||
                    row.visibility === "public" ||
                    row.visibility === "unlisted",
            ),
        );
    }

    const usernames = await getUsernamesByUserId(
        rows.map((row) => row.user_id),
    );
    const roomsById = new Map(
        rows.map((row) => [
            row.id,
            {
                ...toRoomSummary(row),
                userId: row.user_id,
                ownerUsername: usernames.get(row.user_id),
            },
        ]),
    );
    return savedRoomIds.flatMap((id) => {
        const room = roomsById.get(id);
        return room ? [room] : [];
    });
};

/** Minimal owner IDs for public feeds. Never download full owned-room summaries
 * just to decide whether the signed-in viewer may see an edit button. */
export const getOwnedRoomIdsForUser = async (
    userId: string,
): Promise<Room[] | null> => {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select("id")
        .eq("user_id", userId);

    if (error || !data) {
        serverError(
            "failed to fetch owned room IDs",
            error,
            "DB",
            "room_list.owned_ids",
        );
        return null;
    }

    return data.map(({ id }) => ({ id, userId }));
};

// Only a verified owner may query non-public rooms. Return card fields only.
export async function getRoomsForProfile(
    userId: string,
    username: string,
    viewerId: string | null,
): Promise<Room[]> {
    const supabase = await createAdminClient();
    const isOwner = viewerId === userId;
    const rooms: Room[] = [];
    const pageSize = 100;
    for (let offset = 0; ; offset += pageSize) {
        const query = supabase
            .from("rooms")
            .select(ROOM_LIST_FIELDS)
            .eq("user_id", userId);
        const { data, error } = await (
            isOwner ? query : query.eq("visibility", "public")
        )
            .order("updated_at", { ascending: false })
            .order("id")
            .range(offset, offset + pageSize - 1);
        if (error)
            throw new Error("Failed to load rooms for profile", {
                cause: error,
            });
        rooms.push(
            ...data.map((row) => ({
                ...toRoomSummary(row),
                ownerUsername: username,
            })),
        );
        if (data.length < pageSize) return rooms;
    }
}

// The existing feed RPC/cache omit owner IDs. Resolve just the IDs needed for
// this feed in batches and attach current public usernames outside Redis.
export async function addPublicRoomUsernames(rooms: Room[]): Promise<Room[]> {
    if (rooms.length === 0) return rooms;

    const supabase = await createAdminClient();
    const ownerIds = new Map<string, string>();
    for (let offset = 0; offset < rooms.length; offset += 100) {
        const { data, error } = await supabase
            .from("rooms")
            .select("id, user_id")
            .eq("visibility", "public")
            .in(
                "id",
                rooms.slice(offset, offset + 100).map(({ id }) => id),
            );
        if (error) {
            serverError(
                "failed to load public room owners",
                error,
                "DB",
                "room_list.public_owners",
            );
            continue;
        }
        for (const room of data) ownerIds.set(room.id, room.user_id);
    }
    const usernames = await getUsernamesByUserId([...ownerIds.values()]);
    return rooms.map((room) => ({
        ...room,
        ownerUsername: usernames.get(ownerIds.get(room.id) ?? ""),
    }));
}

/** Resolve only currently public summaries, preserving the caller's ranking. */
export async function getPublicRoomsByIds(ids: string[]): Promise<Room[]> {
    if (!ids.length) return [];
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select(ROOM_LIST_FIELDS)
        .eq("visibility", "public")
        .in("id", ids);
    if (error || !data)
        throw new Error("Failed to load related room summaries");
    const usernames = await getUsernamesByUserId(
        data.map((row) => row.user_id),
    );
    const byId = new Map(
        data.map((row) => [
            row.id,
            {
                ...toRoomSummary(row),
                userId: row.user_id,
                ownerUsername: usernames.get(row.user_id),
            },
        ]),
    );
    return ids.flatMap((id) => {
        const room = byId.get(id);
        return room ? [room] : [];
    });
}
