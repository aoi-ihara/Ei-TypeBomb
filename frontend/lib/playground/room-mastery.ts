import type { Item, Room } from "@/type";
import { getAnswerModeOptions, getOfflineItemMode, toLearningAnswerMode } from "../answer-mode";
import { getMasteryGraph } from "./mastery-graph";
import { type ItemMemoryState, type MasteryProgress } from "./memory";
import { memoryStorageId } from "./memory-storage-id";
import { stabilityGradient } from "./stability-gradient";

export type RoomMastery = {
    gradient: string;
    progress: MasteryProgress;
};

/** The list has no selected play mode. Use the first available offline mode,
 * exactly as the play-mode menu orders it, including per-item fallbacks. */
export function buildRoomMastery(
    roomId: string,
    items: Item[],
    disabledFormats: Room["disabledFormats"],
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
    const requested = getAnswerModeOptions(items, disabledFormats)[0]?.value ?? "card";
    const mode = toLearningAnswerMode(requested);
    const modes = Object.fromEntries(items.map(item => [
        item.id, toLearningAnswerMode(getOfflineItemMode(item, items, requested, disabledFormats)),
    ]));
    const ids = items.map(item => item.id);
    return {
        gradient: stabilityGradient(ids, memories, mode, modes),
        progress: getMasteryGraph(ids, memories, now, mode, modes).totals,
    };
}
