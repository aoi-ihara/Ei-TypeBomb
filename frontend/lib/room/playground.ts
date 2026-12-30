import {
    DISTRACTOR_PAGE_SIZE,
    DISTRACTOR_TAG_COLUMNS,
    DISTRACTOR_TAG_VIEW,
    loadRoomDistractorConfig,
    type DistractorTagRow,
} from "../../../backend/shared/distractors";
import { orderedDisabledFormats } from "../../../backend/shared/study-formats";
import { ROOM_ITEMS_SELECT } from "../../../backend/shared/room";
import "server-only";

import type { Room } from "@/type";
import { isRoomAuthorized, isPrivateRoomRevisionAuthorized } from "./auth";
import { createAdminClient } from "@/lib/db/server";
import { serverError } from "@/lib/server-console";

// Called after the route has verified the room-bound play token.
export const getPlaygroundRoom = async (
    roomId: string,
): Promise<Room | null> => {
    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select(
            `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, ${ROOM_ITEMS_SELECT}, link, game_duration, visibility, edit_version`,
        )
        .eq("id", roomId)
        .maybeSingle();

    if (error) {
        serverError(
            "failed to fetch playground room",
            error,
            "DB",
            "room.playground",
        );
        return null;
    }

    if (!data || !Array.isArray(data.items) || data.items.length === 0)
        return null;
    const authorized =
        data.visibility === "private"
            ? await isPrivateRoomRevisionAuthorized(roomId, data.edit_version)
            : await isRoomAuthorized(roomId);
    if (!authorized) return null;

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
        link: data.link,
    } as Room;
};

// Only callers that will render multiple-choice questions need item tags.
export async function getPlaygroundDistractorConfig(room: Room) {
    const supabase = await createAdminClient();
    return await loadRoomDistractorConfig(
        room.id,
        room.items ?? [],
        async (offset, signal) => {
            const { data, error } = await supabase
                .from(DISTRACTOR_TAG_VIEW)
                .select(DISTRACTOR_TAG_COLUMNS)
                .eq("room_id", room.id)
                .order("id")
                .range(offset, offset + DISTRACTOR_PAGE_SIZE - 1)
                .abortSignal(signal);
            if (error) throw error;
            return (data ?? []) as unknown as DistractorTagRow[];
        },
        {
            NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE:
                process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE,
            NEXT_PUBLIC_ETB_API_POSTHOG_URL:
                process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL,
        },
        (error) =>
            serverError(
                "Distractor tags unavailable",
                error,
                "DB",
                "learning.distractor_tags",
                { outcome: "degraded", fallback: "random_choices" },
            ),
    );
}
