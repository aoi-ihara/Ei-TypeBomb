import type { Item } from "@/type";
import type { ItemMemoryState } from "./memory";
import { memoryStorageId } from "./memory-storage-id";
import { summarizeRoomMastery, type RoomMastery } from "./mastery-summary";
export type { RoomMastery } from "./mastery-summary";

/** Translate database UUIDs to the original room item IDs on the server. */
export function buildRoomMastery(
    roomId: string,
    items: Item[],
    stored: ReadonlyMap<string, ItemMemoryState>,
    now: number,
): RoomMastery | null {
    return buildRoomMasteryFromIds(
        roomId,
        items.map((item) => item.id),
        stored,
        now,
    );
}

export function buildRoomMasteryFromIds(
    roomId: string,
    itemIds: readonly string[],
    stored: ReadonlyMap<string, ItemMemoryState>,
    now: number,
): RoomMastery | null {
    const memories: Record<string, ItemMemoryState> = Object.create(null);
    for (const id of itemIds) {
        const memory = stored.get(memoryStorageId(roomId, id));
        if (memory) memories[id] = { ...memory, itemId: id };
    }
    return summarizeRoomMastery(itemIds, memories, now);
}
