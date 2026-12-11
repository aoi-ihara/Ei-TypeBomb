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
    const memories: Record<string, ItemMemoryState> = Object.create(null);
    for (const { id } of items) {
        const memory = stored.get(memoryStorageId(roomId, id));
        if (memory) memories[id] = { ...memory, itemId: id };
    }
    return summarizeRoomMastery(items.map(item => item.id), memories, now);
}
