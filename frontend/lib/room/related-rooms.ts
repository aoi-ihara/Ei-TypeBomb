import "server-only";

import { unstable_rethrow } from "next/navigation";
import { createAdminClient } from "@/lib/db/server";
import { serverError } from "@/lib/server-console";
import { getPublicRoomsByIds } from "./list-queries";
import { matchScore, roomTagMasterSchema, roomTagScoresSchema } from "./search";
import { hasActiveTagScores } from "../../../backend/shared/tag-similarity";
import type { Room } from "@/type";
import { unstable_cache } from "next/cache";
import { createHash } from "node:crypto";
import type { RoomTagScores } from "./search";

const LIMIT = 4;
const PAGE_SIZE = 500;
const SCAN_TIMEOUT_MS = 5000;

/** Call only after the room detail page has authorized the source room. */
export async function getRelatedRooms(roomId: string): Promise<Room[]> {
    try {
        const supabase = await createAdminClient();
        const [source, masterResult] = await Promise.all([
            supabase.from("rooms").select("tags").eq("id", roomId).maybeSingle(),
            supabase.from("tags").select("category,tags,question_template,weight").order("category"),
        ]);
        if (source.error || masterResult.error) throw new Error("Failed to load related room tags");
        const query = roomTagScoresSchema.safeParse(source.data?.tags);
        const master = roomTagMasterSchema.safeParse(masterResult.data);
        if (!query.success || !hasActiveTagScores(query.data) || !master.success || !master.data.length) return [];
        const weights = Object.fromEntries(master.data.map(({ category, weight }) => [category, weight]));
        // The cache key includes current source tags and category weights; changes
        // to other candidates expire within five minutes. Only ranked IDs are cached.
        const fingerprint = createHash("sha256")
            .update(JSON.stringify([query.data, weights])).digest("hex");
        const ids = await unstable_cache(
            () => rankRelatedRoomIds(roomId, query.data, weights),
            ["related-room-ids-v1", roomId, fingerprint],
            { revalidate: 300 },
        )();
        return await getPublicRoomsByIds(ids);
    } catch (error) {
        unstable_rethrow(error);
        serverError("failed to load related rooms", error, "DB", "room.related");
        return [];
    }
}

async function rankRelatedRoomIds(roomId: string, query: RoomTagScores, weights: Record<string, number>): Promise<string[]> {
    const supabase = await createAdminClient();
    const matches: { id: string; score: number }[] = [];
    const signal = AbortSignal.timeout(SCAN_TIMEOUT_MS);
    type Candidate = { id: string; tags: unknown };
    const fetchPage = async (cursor: string | null): Promise<Candidate[]> => {
        const page = supabase.from("rooms").select("id,tags")
            .eq("visibility", "public").neq("id", roomId).order("id").limit(PAGE_SIZE);
        const result = await (cursor === null ? page : page.gt("id", cursor)).abortSignal(signal);
        if (result.error || !result.data) throw new Error("Failed to load related room candidates");
        return result.data;
    };
    let cursor: string | null = null;
    for (;;) {
        signal.throwIfAborted();
        const rows = await fetchPage(cursor);
        for (const row of rows) {
            const candidate = roomTagScoresSchema.safeParse(row.tags);
            if (!candidate.success || !hasActiveTagScores(candidate.data)) continue;
            matches.push({ id: row.id, score: matchScore(query, candidate.data, weights) });
        }
        matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
        matches.length = Math.min(matches.length, LIMIT);
        if (rows.length < PAGE_SIZE) break;
        cursor = rows[rows.length - 1].id;
    }
    return matches.map(({ id }) => id);

}
