import type { Item } from "@/type";
import { getMasteryGraph } from "./mastery-graph";
import { type AnswerModeResult, type ItemMemoryState, type MasteryProgress } from "./memory";
import { memoryStorageId } from "./memory-storage-id";
import { getGraphStability, stabilityGradient } from "./stability-gradient";

export type RoomMastery = {
    gradient: string;
    progress: MasteryProgress;
};

/** The list is mode-independent: choose the strongest reviewed track per item.
 * Keep historical learning even if a format is subsequently disabled.
 * Ties prefer typed recall, the stronger form of evidence. */
export function buildRoomMastery(
    roomId: string,
    items: Item[],
    stored: ReadonlyMap<string, ItemMemoryState>,
    now: number,
): RoomMastery | null {
    if (!items.length) return null;
    const memories: Record<string, ItemMemoryState> = Object.create(null);
    for (const { id } of items) {
        const memory = stored.get(memoryStorageId(roomId, id));
        if (memory) memories[id] = { ...memory, itemId: id };
    }
    // Old records for removed items are not evidence of current set progress.
    if (Object.keys(memories).length === 0) return null;
    const modes: Record<string, AnswerModeResult> = Object.create(null);
    for (const { id } of items) {
        const memory = memories[id];
        modes[id] = getGraphStability(memory, "selection") > getGraphStability(memory, "input")
            ? "selection"
            : "input";
    }
    const ids = items.map(item => item.id);
    return {
        gradient: stabilityGradient(ids, memories, "input", modes),
        progress: getMasteryGraph(ids, memories, now, "input", modes).totals,
    };
}
