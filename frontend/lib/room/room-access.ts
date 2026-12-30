import "server-only";

import type { RoomVisibility } from "@/type";
import { createAdminClient } from "../db/server";
import { serverError } from "../server-console";
import { AuthDiagnosticError } from "../../../backend/shared/authDiagnostics";

type RoomAccess = {
    visibility: RoomVisibility;
    user_id: string | null;
    has_password: boolean;
    auth_version: number | null;
    edit_version: number;
};

type RoomAccessResult =
    | { access: RoomAccess | null; failure: null }
    | { access: null; failure: AuthDiagnosticError };

export async function readRoomAccessResult(
    roomId: string,
): Promise<RoomAccessResult> {
    try {
        const supabase = await createAdminClient();
        const { data, error, status } = await supabase
            .rpc("read_room_access", { p_room_id: roomId })
            .maybeSingle<RoomAccess>();
        if (error) {
            serverError(
                "failed to read room access",
                error,
                "DB",
                "room.access",
            );
            return {
                access: null,
                failure:
                    status > 0
                        ? new AuthDiagnosticError(
                              "room_access",
                              "ROOM_ACCESS_HTTP_ERROR",
                              undefined,
                              status,
                          )
                        : new AuthDiagnosticError(
                              "room_access",
                              "ROOM_ACCESS_UNAVAILABLE",
                          ),
            };
        }
        return { access: data, failure: null };
    } catch (error) {
        serverError(
            "Room access lookup failed",
            error,
            "DB",
            "room.access_lookup",
        );
        return {
            access: null,
            failure: new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_UNAVAILABLE",
            ),
        };
    }
}

export async function readRoomAccess(
    roomId: string,
): Promise<RoomAccess | null> {
    return (await readRoomAccessResult(roomId)).access;
}
