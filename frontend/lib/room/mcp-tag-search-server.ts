import "server-only";
import { createAdminClient } from "@/lib/db/server";
import { createRoomKeywordScorer } from "./exam-search";
import {
    explicitTagMatchScore,
    rankRoomMatches,
    roomTagMasterSchema,
    roomTagScoresSchema,
} from "./search";
import type { RoomTagMaster, RoomTagScores } from "./search";
import { beginRoomSearch } from "./search-limits";
import { assertUniqueMcpTagCategories } from "./mcp-tag-search";
import { iteratePublicRoomSearchRows } from "./public-search-rows";

async function fetchMcpTagMaster() {
    const supabase = await createAdminClient();
    // A shared in-flight lookup must settle even when the database is unresponsive.
    const result = await supabase
        .from("tags")
        .select("category,tags,question_template,weight")
        .order("category")
        .abortSignal(AbortSignal.timeout(3_000));
    if (result.error) throw result.error;
    const master = roomTagMasterSchema.parse(result.data);
    assertUniqueMcpTagCategories(master);
    if (!master.some((category) => category.tags.length))
        throw new Error("Empty tag master");
    return master;
}

// Public, non-personal master only. Bound reads per instance, coalesce
// concurrent requests and briefly back off on failures without serving stale data.
const MASTER_TTL_MS = 30_000;
const MASTER_FAILURE_TTL_MS = 5_000;
let cachedMaster: Promise<RoomTagMaster> | undefined;
let masterExpiresAt = 0;
let masterPending = false;
export function loadMcpTagMaster(): Promise<RoomTagMaster> {
    if (cachedMaster && (masterPending || Date.now() < masterExpiresAt))
        return cachedMaster;
    masterPending = true;
    cachedMaster = fetchMcpTagMaster()
        .then(
            (master) => {
                masterExpiresAt = Date.now() + MASTER_TTL_MS;
                return master;
            },
            (error) => {
                masterExpiresAt = Date.now() + MASTER_FAILURE_TTL_MS;
                throw error;
            },
        )
        .finally(() => {
            masterPending = false;
        });
    return cachedMaster;
}

export async function rankMcpPublicTags(
    userId: string,
    query: string,
    tags: RoomTagScores,
    master: RoomTagMaster,
) {
    const releaseSearch = beginRoomSearch(userId);
    if (!releaseSearch) return { retryAfter: 5 } as const;
    try {
        const supabase = await createAdminClient();
        const quota = await supabase.rpc("reserve_room_search", {
            p_user_id: userId,
            p_ip_hash: null,
        });
        if (quota.error || !Number.isInteger(quota.data))
            throw new Error("Search quota unavailable");
        if (quota.data > 0) return { retryAfter: quota.data } as const;
        const weights = Object.fromEntries(
            master.map(({ category, weight }) => [category, weight]),
        );
        const keyword = createRoomKeywordScorer(query);
        const matches: Parameters<typeof rankRoomMatches>[0] = [];
        for await (const room of iteratePublicRoomSearchRows(supabase)) {
            const scores = roomTagScoresSchema.safeParse(room.tags);
            const semantic = explicitTagMatchScore(
                tags,
                scores.success ? scores.data : {},
                weights,
            );
            const lexical = query ? keyword(room) : { priority: 0, keyword: 0 };
            if (semantic > 0 || lexical.keyword > 0 || lexical.priority > 0) {
                matches.push({ id: room.id, semantic, ...lexical });
            }
        }
        return { ids: rankRoomMatches(matches) } as const;
    } finally {
        releaseSearch();
    }
}
