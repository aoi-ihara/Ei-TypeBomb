import type { DisablableFormat } from "./study-formats";

export type TypedRecallItem = {
    id: string;
    type: "typed_recall";
    prompt: string;
    answer: string;
    readings?: string[];
};
export type Item = TypedRecallItem;
export type User = { id: string; displayName?: string; pulse?: string };
export type BombState = {
    id: string;
    holder: number;
    status: number;
    wordIndex?: number;
    at: number;
    turn: number;
    hintLength?: number;
};
export type GameLoser = { id: string; displayName?: string };
export type Room = {
    id: string;
    userId?: string;
    title?: string;
    explanation?: string;
    items: Item[];
    maxPlayers?: number;
    bombCount?: number | null;
    disabledFormats?: DisablableFormat[];
    distractorConfig?: import("./distractors").DistractorConfig;
    gameDuration: number;
    password?: string | null;
    createdAt?: string;
    updatedAt?: string;
    users: User[];
    isStart: boolean;
    gameId?: string;
    bombHolder: number;
    wordIndex?: number;
    bombStatus: number;
    bombs?: BombState[];
    losers?: GameLoser[];
    typingFocusPlayerId?: string;
    typingFocusInput?: string;
};
// Serializable deadlines in epoch milliseconds. Transport IDs are opaque player IDs.
export type GameState = {
    room: Room;
    /** Recent room-wide question indices; authoritative and persisted across failover. */
    recentItemIndices?: number[];
    wordAt?: number;
    bombAt?: number;
    revision: number;
};
