import type { View } from "@/type";
import { rankKeywordRooms } from "./exam-search";

type SearchableRoom = {
    id: string;
    title?: string | null;
    link?: string | null;
    explanation?: string | null;
};

export const usesSemanticRoomSearch = (view: View) =>
    view === "recommended" || view === "latest";

/** Apply ranking only to rooms already authorized for the selected view. */
export function applyRoomSearch<T extends SearchableRoom>(
    rooms: T[],
    query: string,
    rankedIds: readonly string[] | null,
): T[] {
    if (rankedIds === null) return rankKeywordRooms(query, rooms);
    const byId = new Map(rooms.map((room) => [room.id, room]));
    return rankedIds.flatMap((id) => byId.get(id) ?? []);
}

/** Apply a caller-supplied public ranking, with local keyword fallback. */
export async function searchRoomsForView<T extends SearchableRoom>(
    view: View,
    rooms: T[],
    query: string,
    searchPublic: (query: string) => Promise<readonly string[] | null>,
): Promise<T[]> {
    if (!query.trim()) return rooms;
    const ids = usesSemanticRoomSearch(view)
        ? await searchPublic(query.trim())
        : null;
    return applyRoomSearch(rooms, query.trim(), ids);
}

export function parseRankedRoomIds(result: unknown): string[] | null {
    if (typeof result !== "object" || result === null || !("ids" in result))
        return null;
    return Array.isArray(result.ids) &&
        result.ids.every((id: unknown) => typeof id === "string")
        ? result.ids
        : null;
}
