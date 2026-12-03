"use server";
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

    // Saving is not an access grant. Even direct server-action calls must
    // reject another user's private room, regardless of a password session.
    const { data: room, error: roomError } = await supabase
        .from("ei_typebomb_rooms")
        .select("user_id, visibility")
        .eq("id", roomId)
        .maybeSingle();
    if (roomError || !room || (
        room.user_id !== userId &&
        room.visibility !== "public" &&
        room.visibility !== "unlisted"
    )) {
        return { saved: false, error: "このルームは保存できません。" };
    }

    const { data, error } = await supabase.rpc(
        "toggle_ei_typebomb_saved_room",
        {
            p_user_id: userId,
            p_room_id: roomId,
        },
    );

    if (error || typeof data !== "boolean") {
        console.error("Failed to toggle saved room:", error);
        return {
            saved: false,
            error: "ルームの保存状態を更新できませんでした。",
        };
    }

    revalidateRoomLists();
    return { saved: data, error: null };
};
