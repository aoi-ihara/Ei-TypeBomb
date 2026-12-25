"use server";
import { serverError } from "@/lib/server-console";
import { revalidateRoomLists } from "./revalidate";

import { createAdminClient } from "@/lib/db/server";
import { getSavedRoomIdsForUser } from "./list-queries";
import { getUser } from "@/lib/auth/session";

export const getSavedRoomIds = async (): Promise<string[]> => {
    const userId = await getUser();
    if (!userId) return [];
    return (await getSavedRoomIdsForUser(userId)) ?? [];
};

export const toggleSavedRoom = async (
    roomId: string,
): Promise<{ saved: boolean; error: string | null }> => {
    const [userId, supabase] = await Promise.all([
        getUser(),
        createAdminClient(),
    ]);
    if (!userId) {
        return { saved: false, error: "サインインが必要です。" };
    }

    // The database atomically authorizes new saves and allows existing saves
    // to be removed even if the set has since become private.
    const { data, error } = await supabase.rpc(
        "toggle_ei_typebomb_saved_room",
        {
            p_user_id: userId,
            p_room_id: roomId,
        },
    );

    if (error?.code === "42501") {
        return { saved: false, error: "このセットは保存できません。" };
    }
    if (error || typeof data !== "boolean") {
        serverError("Failed to toggle saved room", error, "DB", "room.save");
        return {
            saved: false,
            error: "セットの保存状態を更新できませんでした。",
        };
    }

    revalidateRoomLists();
    return { saved: data, error: null };
};
