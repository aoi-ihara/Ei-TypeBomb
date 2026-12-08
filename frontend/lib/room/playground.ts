import { DISTRACTOR_PAGE_SIZE, DISTRACTOR_TAG_COLUMNS, loadRoomDistractorConfig, type DistractorTagRow } from "../../../backend/shared/distractors";
import { orderedDisabledFormats } from "../../../backend/shared/study-formats";
import { ROOM_ITEMS_SELECT } from "../../../backend/shared/room";
import "server-only";

import type { Room } from "@/type";
import { createAdminClient } from "@/lib/db/server";
import { serverError } from "@/lib/server-console";

// Called after the route has verified the room-bound play token.
export const getPlaygroundRoom = async (roomId: string): Promise<Room | null> => {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select(
            `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, ${ROOM_ITEMS_SELECT}, link, game_duration`,
        )
        .eq("id", roomId)
        .maybeSingle();

    if (error) {
        serverError("failed to fetch playground room", error, "DB");
        return null;
    }

    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
        return null;
    }

    const distractorConfig = await loadRoomDistractorConfig(roomId, data.items as NonNullable<Room["items"]>, async offset => {
        const { data, error } = await supabase.from("items").select(DISTRACTOR_TAG_COLUMNS)
            .eq("room_id", roomId).order("id").range(offset, offset + DISTRACTOR_PAGE_SIZE - 1);
        if (error) throw error;
        return (data ?? []) as unknown as DistractorTagRow[];
    }, process.env);
    return {
        id: data.id,
        title: data.title,
        userId: data.user_id,
        explanation: data.explanation,
        maxPlayers: data.max_players,
        bombCount: data.bomb_count ?? null,
        disabledFormats: orderedDisabledFormats(data.disabled_formats),
        gameDuration: data.game_duration ?? 20,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        items: data.items,
        distractorConfig,
        link: data.link,
    } as Room;
};
