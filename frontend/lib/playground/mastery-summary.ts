import { getMasteryGraph } from "./mastery-graph";
import type {
    AnswerModeResult,
    ItemMemoryState,
    MasteryProgress,
} from "./memory";
import { getGraphStability, stabilityGradient } from "./stability-gradient";

export type RoomMastery = {
    gradient: string;
    progress: MasteryProgress;
};

/** Current item IDs only; strongest reviewed track per item, ties prefer recall.
 * Shared by server-backed and guest-local mastery. */
export function summarizeRoomMastery(
    itemIds: readonly string[],
    stored: Readonly<Record<string, ItemMemoryState>>,
    now: number,
): RoomMastery | null {
    const ids = [...new Set(itemIds)];
    const memories: Record<string, ItemMemoryState> = Object.create(null);
    const modes: Record<string, AnswerModeResult> = Object.create(null);
    for (const id of ids) {
        const memory = Object.hasOwn(stored, id) ? stored[id] : undefined;
        if (!memory) continue;
        memories[id] = memory;
        modes[id] =
            getGraphStability(memory, "selection") >
            getGraphStability(memory, "input")
                ? "selection"
                : "input";
    }
    if (!Object.keys(memories).length) return null;
    return {
        gradient: stabilityGradient(ids, memories, "input", modes),
        progress: getMasteryGraph(ids, memories, now, "input", modes).totals,
    };
}
