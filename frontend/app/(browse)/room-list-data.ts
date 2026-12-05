import { getUserDetails } from "@/lib/auth/session";
import { getPublicRooms } from "@/lib/room/get";
import { getOwnedRoomsForUser, getOwnedRoomIdsForUser, getSavedRoomIdsForUser, getSavedRoomsForUser } from "@/lib/room/list-queries";
import type { View } from "@/type";
import { cache } from "react";

export const getRoomListData = cache(async (view: View) => {
    // Personal lists do not need the shared public feed.
    const publicRoomsRequest = view === "mine" || view === "saved" ? Promise.resolve([]) : getPublicRooms();
    const currentUser = await getUserDetails();
    const [publicRooms, myRooms, savedRoomIds] = await Promise.all([
        publicRoomsRequest,
        currentUser
            ? view === "mine" || view === "saved"
                ? getOwnedRoomsForUser(currentUser.id)
                : getOwnedRoomIdsForUser(currentUser.id)
            : Promise.resolve([]),
        currentUser ? getSavedRoomIdsForUser(currentUser.id) : Promise.resolve([]),
    ]);

    const savedRooms = currentUser && view === "saved" && savedRoomIds
        ? await getSavedRoomsForUser(currentUser.id, savedRoomIds)
        : [];

    return {
        publicRooms,
        savedRooms: savedRooms ?? [],
        myRooms: myRooms ?? [],
        currentUser,
        initialSavedRoomIds: savedRoomIds,
    };
});
