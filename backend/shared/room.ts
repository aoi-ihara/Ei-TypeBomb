import { orderedDisabledFormats, type DisablableFormat } from "./study-formats";
import type { Room } from "./types";

export const ROOM_ITEMS_SELECT = "items:room_item_data";

/** Column projection reused by each room loader to prevent schema drift. */
export const ROOM_SELECT_COLUMNS = `
    id,
    title,
    user_id,
    explanation,
    max_players,
    bomb_count,
    game_duration,
    disabled_formats,
    password,
    created_at,
    updated_at,
    ${ROOM_ITEMS_SELECT}
`;

/** Database columns shared by the Node and Cloudflare room loaders. */
export type RoomRow = {
    id: string;
    title: string | null;
    user_id: string | null;
    explanation: string | null;
    max_players: number | null;
    bomb_count?: number | null;
    game_duration: number | null;
    disabled_formats?: DisablableFormat[];
    password?: string | null;
    created_at: string | null;
    updated_at: string | null;
    items: Room["items"] | null;
};

export function roomFromRow(data: RoomRow): Room {
    return {
        id: data.id,
        title: data.title ?? undefined,
        userId: data.user_id ?? undefined,
        explanation: data.explanation ?? undefined,
        maxPlayers: data.max_players ?? undefined,
        bombCount: data.bomb_count ?? null,
        gameDuration: data.game_duration ?? 20,
        disabledFormats: orderedDisabledFormats(data.disabled_formats),
        password: data.password,
        createdAt: data.created_at ?? undefined,
        updatedAt: data.updated_at ?? undefined,
        items: data.items ?? [],
        users: [],
        isStart: false,
        bombHolder: 0,
        bombStatus: 0,
    };
}
