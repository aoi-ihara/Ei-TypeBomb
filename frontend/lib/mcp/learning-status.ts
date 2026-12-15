import type { Item } from "@/type";
import { buildRoomMastery } from "../playground/room-mastery";
import { masterySegments } from "../playground/mastery-graph";
import { getGraphStability } from "../playground/stability-gradient";
import {
    getRecognitionRetrievability,
    getRetrievability,
    MASTERY_RETRIEVABILITY_THRESHOLD,
    type ItemMemoryState,
} from "../playground/memory";
import { memoryStorageId } from "../playground/memory-storage-id";

/** Same strongest-track selection and horizon counts as the set-list mastery bar.
 * Unlearned items count as zero in the mean; an empty set has no mean. */
export function summarizeMcpLearningStatus(
    roomId: string,
    items: Item[],
    stored: ReadonlyMap<string, ItemMemoryState>,
    now: number,
) {
    const ids = [...new Set(items.map((item) => item.id))];
    const progress = buildRoomMastery(roomId, items, stored, now)?.progress ?? {
        total: ids.length,
        masteredNow: 0,
        masteredAfter3Hours: 0,
        masteredAfter24Hours: 0,
    };
    let learned = 0;
    let sum = 0;
    for (const id of ids) {
        const memory = stored.get(memoryStorageId(roomId, id));
        const recall = getGraphStability(memory, "input");
        const recognition = getGraphStability(memory, "selection");
        if (Math.max(recall, recognition) > 0) learned++;
        const value =
            recognition > recall
                ? getRecognitionRetrievability(memory, now)
                : getRetrievability(memory, now);
        if (Number.isFinite(value)) sum += value;
    }
    const { segments } = masterySegments(progress);
    return {
        total_items: progress.total,
        learned_items: learned,
        unlearned_items: progress.total - learned,
        average_retention: progress.total ? sum / progress.total : null,
        retention_threshold: MASTERY_RETRIEVABILITY_THRESHOLD,
        distribution: {
            after_24_hours: segments.after24Hours,
            after_3_hours_only: segments.after3HoursOnly,
            now_only: segments.nowOnly,
            below_threshold_now: segments.belowThresholdNow,
        },
        calculated_at: new Date(now).toISOString(),
    };
}

export type McpLearningStatus = ReturnType<typeof summarizeMcpLearningStatus>;
