import posthog from "posthog-js";
import type { RoomVisibility } from "@/type";
import type { OfflineAnswerMode } from "@/lib/answer-mode";

export type GameFormat = "typing" | "choice" | "card";
export type GameContext = { room_id: string; visibility: RoomVisibility } & (
    | { mode: "online"; format: "typing" }
    | { mode: "offline"; format: GameFormat }
);
type Properties = Record<string, string | number | boolean | null>;

export function gameFormat(mode: OfflineAnswerMode): GameFormat {
    return mode === "input"
        ? "typing"
        : mode === "selection"
          ? "choice"
          : "card";
}

export function captureGame(
    event: "game_started" | "game_quited",
    context: GameContext,
    properties?: Properties,
): void;
export function captureGame(
    event: "game_finished" | "game_won" | "game_lost",
    context: Extract<GameContext, { mode: "online" }>,
    properties?: Properties,
): void;
export function captureGame(
    event: string,
    context: GameContext,
    properties: Properties = {},
): void {
    try {
        posthog.capture(event, { ...properties, ...context });
    } catch {
        // Analytics must never interrupt gameplay.
    }
}
