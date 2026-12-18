import type { Room, View } from "@/type";

type RoomListViewInput = {
    view: View;
    publicRooms: Room[];
    myRooms: Room[];
    savedRoomIds: readonly string[];
    savedRooms?: readonly Room[];
    currentUserId: string | null;
};

/** Only the signed-in room creator can access the edit action. */
export const getEditableRoomIds = (
    myRooms: readonly Room[],
    currentUserId: string | null,
): ReadonlySet<string> =>
    new Set(
        currentUserId
            ? myRooms
                  .filter((room) => room.userId === currentUserId)
                  .map((room) => room.id)
            : [],
    );

/**
 * Shared selection/ordering rules for the website and MCP.
 * Public feeds never use saved-room summaries. The saved view uses fresh,
 * viewer-scoped summaries, not the potentially stale public feed.
 */
export const selectRoomsForView = ({
    view,
    publicRooms,
    myRooms,
    savedRoomIds,
    savedRooms = [],
    currentUserId,
}: RoomListViewInput): Room[] => {
    if (view === "latest") {
        return publicRooms
            .filter((room) => room.visibility === "public")
            .sort(
                (a, b) =>
                    new Date(b.createdAt ?? 0).getTime() -
                    new Date(a.createdAt ?? 0).getTime(),
            );
    }

    if (view === "mine") {
        return [...myRooms].sort(
            (a, b) =>
                new Date(b.updatedAt ?? 0).getTime() -
                new Date(a.updatedAt ?? 0).getTime(),
        );
    }

    if (view === "saved") {
        if (!currentUserId) return [];
        const ids = new Set(savedRoomIds);
        return savedRooms.filter(
            (room) =>
                ids.has(room.id) &&
                (room.visibility === "public" ||
                    room.visibility === "unlisted" ||
                    (room.visibility === "private" &&
                        room.userId === currentUserId)),
        );
    }

    const roomsById = new Map<string, Room>();
    for (const room of publicRooms) {
        if (room.visibility === "public") roomsById.set(room.id, room);
    }
    for (const room of myRooms) {
        roomsById.set(room.id, {
            // Minimal owner-ID records must not replace full public summaries.
            ...(roomsById.get(room.id) ?? {}),
            ...room,
            userId: room.userId ?? currentUserId ?? undefined,
        });
    }

    return [...roomsById.values()].filter(
        (room) => room.visibility === "public",
    );
};
