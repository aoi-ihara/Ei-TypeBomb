import { serverError } from "@/lib/server-console";
import "server-only";

import { getUser } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/db/server";
import isUUID from "validator/es/lib/isUUID";

export type RoomPlayMode = "online" | "offline";

/**
 * Called only after the server has authorized a room entry.
 * All rooms update played_at; only public rooms contribute to recommendations.
 * Guests are deliberately recorded with a null user ID.
 */
export const recordRoomPlay = async (
    roomId: string,
    playMode: RoomPlayMode,
): Promise<void> => {
    if (
        !isUUID(roomId, 4) ||
        (playMode !== "online" && playMode !== "offline")
    ) {
        return;
    }

    try {
        // Resolve the identity while the request is active. A missing session
        // (or failed identity lookup) must not suppress a guest play.
        const [userId, supabase] = await Promise.all([
            getUser().catch((error: unknown) => {
                serverError(
                    "Failed to resolve play identity",
                    error,
                    "AUTH",
                    "room.play_identity",
                );
                return null;
            }),
            createAdminClient(),
        ]);

        // Await the write before returning the successful entry response.
        const { error } = await supabase.rpc("record_ei_typebomb_room_play", {
            p_room_id: roomId,
            p_user_id: userId ?? null,
            p_play_mode: playMode,
        });
        if (error) {
            serverError(
                "Failed to record room play",
                error,
                "DB",
                "room.record_play",
            );
        }
    } catch (error) {
        // A recording failure must not prevent a player from entering.
        serverError(
            "Failed to record room play",
            error,
            "DB",
            "room.record_play_exception",
        );
    }
};
