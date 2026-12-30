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
const CACHE_SECONDS = 300;

const getCategoryWeights = unstable_cache(
    async () => {
        const supabase = await createAdminClient();
        const result = await supabase
            .from("tags")
            .select("category,weight")
            .order("category");
        if (result.error)
            throw new Error("Failed to load related room category weights");
        const master = roomTagMasterSchema.element
            .pick({ category: true, weight: true })
            .array()
            .parse(result.data);
        return Object.fromEntries(
            master.map(({ category, weight }) => [category, weight]),
        );
    },
    ["related-room-category-weights-v1"],
    { revalidate: CACHE_SECONDS },
);

/** Call only after the room detail page has authorized the source room. */
export async function getRelatedRooms(roomId: string): Promise<Room[]> {
    try {
        const supabase = await createAdminClient();
        const source = await supabase
            .from("rooms")
            .select("tags,visibility")
            .eq("id", roomId)
            .maybeSingle();
        if (source.error) throw new Error("Failed to load related room tags");
        const query = roomTagScoresSchema.safeParse(source.data?.tags);
        if (!query.success || !hasActiveTagScores(query.data)) return [];
        const weights = await getCategoryWeights();
        if (!Object.keys(weights).length) return [];
        const rank = () => rankRelatedRoomIds(roomId, query.data, weights);
        let ids: string[];
        if (source.data?.visibility === "public") {
            const fingerprint = createHash("sha256")
                .update(JSON.stringify([query.data, weights]))
                .digest("hex");
            ids = await unstable_cache(
                rank,
                ["related-room-ids-v2", roomId, fingerprint],
                { revalidate: CACHE_SECONDS },
            )();
        } else {
            ids = await rank();
        }
        // Cached IDs may refer to sets that have since become private.
        return await getPublicRoomsByIds(ids);
    } catch (error) {
        unstable_rethrow(error);
        serverError(
            "failed to load related rooms",
            error,
            "DB",
            "room.related",
        );
        return [];
    }
}

async function rankRelatedRoomIds(
    roomId: string,
    query: RoomTagScores,
    weights: Record<string, number>,
): Promise<string[]> {
    const supabase = await createAdminClient();
    const matches: { id: string; score: number }[] = [];
    const signal = AbortSignal.timeout(SCAN_TIMEOUT_MS);
    type Candidate = { id: string; tags: unknown };
    const fetchPage = async (cursor: string | null): Promise<Candidate[]> => {
        const page = supabase
            .from("rooms")
            .select("id,tags")
            .eq("visibility", "public")
            .neq("id", roomId)
            .not("tags", "is", null)
            .neq("tags", "{}")
            .order("id")
            .limit(PAGE_SIZE);
        const result = await (
            cursor === null ? page : page.gt("id", cursor)
        ).abortSignal(signal);
        if (result.error || !result.data)
            throw new Error("Failed to load related room candidates");
        return result.data;
    };
    let cursor: string | null = null;
    for (;;) {
        signal.throwIfAborted();
        const rows = await fetchPage(cursor);
        for (const row of rows) {
            const candidate = roomTagScoresSchema.safeParse(row.tags);
            if (!candidate.success || !hasActiveTagScores(candidate.data))
                continue;
            matches.push({
                id: row.id,
                score: matchScore(query, candidate.data, weights),
            });
        }
        matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
        matches.length = Math.min(matches.length, LIMIT);
        if (rows.length < PAGE_SIZE) break;
        cursor = rows[rows.length - 1].id;
    }
    return matches.map(({ id }) => id);
}
