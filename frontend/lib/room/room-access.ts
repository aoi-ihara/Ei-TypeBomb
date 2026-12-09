import "server-only";

import type { RoomVisibility } from "@/type";
import { createAdminClient } from "../db/server";
import { serverError } from "../server-console";

type RoomAccess = {
    visibility: RoomVisibility;
    user_id: string | null;
    has_password: boolean;
    auth_version: number | null;
    edit_version: number;
};

export async function readRoomAccess(roomId: string): Promise<RoomAccess | null> {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .rpc("read_room_access", { p_room_id: roomId })
        .maybeSingle<RoomAccess>();
    if (error) serverError("failed to read room access", error, "DB", "room.access");
    return error ? null : data;
}
