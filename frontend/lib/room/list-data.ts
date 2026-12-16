import "server-only";

import { getPublicRooms } from "./get";
import type { View } from "@/type";
import {
    getOwnedRoomsForUser,
    getSavedRoomIdsForUser,
    getSavedRoomsForUser,
} from "./list-queries";

/**
 * Source of truth for the three room-list views (web and MCP).
 * A browser session supplies its validated user ID; MCP supplies the ID from
 * the verified access token. Neither path accepts a user ID from the client.
 */
export const getRoomCollectionsForUser = async (
    userId: string | null,
    { strict = false, view }: { strict?: boolean; view?: View } = {},
) => {
    const [publicRooms, ownedRooms, savedRoomIds] = await Promise.all([
        view === "saved" || view === "mine"
            ? Promise.resolve([])
            : getPublicRooms(),
        userId ? getOwnedRoomsForUser(userId) : Promise.resolve([]),
        userId ? getSavedRoomIdsForUser(userId) : Promise.resolve([]),
    ]);

    const savedRooms =
        userId && view === "saved" && savedRoomIds
            ? await getSavedRoomsForUser(userId, savedRoomIds)
            : [];

    if (
        strict &&
        (ownedRooms === null || savedRoomIds === null || savedRooms === null)
    ) {
        throw new Error("Failed to load authenticated room lists");
    }

    return {
        publicRooms,
        myRooms: ownedRooms ?? [],
        savedRoomIds: savedRoomIds ?? [],
        savedRooms: savedRooms ?? [],
    };
};
