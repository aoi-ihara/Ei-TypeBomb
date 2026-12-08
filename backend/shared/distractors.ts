import type { Item } from "./types";
import { hasActiveTagScores, matchScore, type TagScores } from "./tag-similarity";

export const DISTRACTOR_FLAG = "etb-distractor-selection";
export const DEFAULT_MINIMUM_MATCH_SCORE = -5;

type Category = { category: string; tags: string[] };

// Store one dictionary and compact scores rather than repeating 64 tag names
// in every replicated online room snapshot.
export type DistractorConfig = {
    minimumScore: number;
    categories: Category[];
    scoresByItemId: Record<string, string>;
};

export const DISTRACTOR_TAG_COLUMNS =
    "id,source_item_id,question,answer,tags_json,tags_version,edit_version";
export const DISTRACTOR_PAGE_SIZE = 500;

export type DistractorTagRow = {
    id: string;
    source_item_id: string | null;
    question: string;
    answer: string;
    tags_json: unknown;
    tags_version: number | string | null;
    edit_version: number | string;
};

type FlagEnvironment = {
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?: string;
    NEXT_PUBLIC_POSTHOG_KEY?: string;
    POSTHOG_HOST?: string;
    NEXT_PUBLIC_POSTHOG_HOST?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function parseScores(value: unknown): TagScores | undefined {
    if (!isRecord(value)) return;
    const entries = Object.entries(value);
    if (!entries.length || !entries.every(([, tags]) => isRecord(tags) &&
        Object.values(tags).every(score =>
            typeof score === "number" && Number.isInteger(score) && score >= 0 && score <= 99,
        ))) return;
    return value as TagScores;
}

// The search coefficient is a sum of logarithms, not a percentage.
// Support the earlier positive similarityStrength payload as a loss budget.
export function minimumMatchScore(payload: unknown): number {
    if (typeof payload === "string") {
        try { payload = JSON.parse(payload); } catch { return DEFAULT_MINIMUM_MATCH_SCORE; }
    }
    if (!isRecord(payload)) return DEFAULT_MINIMUM_MATCH_SCORE;
    const score = payload.minimumScore;
    if (typeof score === "number" && Number.isFinite(score) && score >= -100 && score <= 1) return score;
    const legacy = payload.similarityStrength;
    if (typeof legacy === "number" && Number.isFinite(legacy) && legacy >= 0 && legacy <= 100) return -legacy;
    return DEFAULT_MINIMUM_MATCH_SCORE;
}

export function thresholdFromFlagResponse(response: unknown): number {
    if (!isRecord(response) || response.errorsWhileComputingFlags === true) return DEFAULT_MINIMUM_MATCH_SCORE;
    const detail = isRecord(response.flags) ? response.flags[DISTRACTOR_FLAG] : undefined;
    if (isRecord(detail)) {
        if (detail.enabled !== true) return DEFAULT_MINIMUM_MATCH_SCORE;
        if (isRecord(detail.metadata) && detail.metadata.payload != null)
            return minimumMatchScore(detail.metadata.payload);
    }
    const legacy = isRecord(response.featureFlags) ? response.featureFlags[DISTRACTOR_FLAG] : undefined;
    if (legacy === false || legacy === undefined && !isRecord(detail)) return DEFAULT_MINIMUM_MATCH_SCORE;
    return minimumMatchScore(isRecord(response.featureFlagPayloads)
        ? response.featureFlagPayloads[DISTRACTOR_FLAG] : undefined);
}

async function fetchThreshold(roomId: string, env: FlagEnvironment, signal: AbortSignal): Promise<number> {
    const token = env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN || env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!token) return DEFAULT_MINIMUM_MATCH_SCORE;
    try {
        // Assignment is room-scoped, not player-scoped, so all online players
        // and replacement servers agree. Do not send room content or its raw ID.
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(roomId));
        const roomKey = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
        const host = (env.POSTHOG_HOST || env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/$/, "");
        const response = await fetch(host + "/flags?v=2", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, distinct_id: "etb-distractor-room:" + roomKey }),
            signal,
            cache: "no-store",
        });
        return response.ok ? thresholdFromFlagResponse(await response.json()) : DEFAULT_MINIMUM_MATCH_SCORE;
    } catch {
        return DEFAULT_MINIMUM_MATCH_SCORE;
    }
}

export function buildDistractorConfig(
    items: readonly Item[], rows: readonly DistractorTagRow[], minimumScore = DEFAULT_MINIMUM_MATCH_SCORE,
): DistractorConfig | undefined {
    const byId = new Map(items.map(item => [item.id, item]));
    const scores = new Map<string, TagScores>();
    const dictionary = new Map<string, Set<string>>();
    for (const row of rows) {
        const id = row.source_item_id ?? row.id;
        const item = byId.get(id);
        // The playable JSON uses source_item_id when present. Reject outdated
        // analysis or a row changed between the two database reads.
        if (!item || row.question !== item.prompt || row.answer !== item.answer ||
            row.tags_version == null || row.tags_version !== row.edit_version) continue;
        const tags = parseScores(row.tags_json);
        if (!tags || !hasActiveTagScores(tags)) continue;
        scores.set(id, tags);
        for (const [category, values] of Object.entries(tags)) {
            const names = dictionary.get(category) ?? new Set<string>();
            for (const name of Object.keys(values)) names.add(name);
            dictionary.set(category, names);
        }
    }
    if (!scores.size) return;
    const categories = [...dictionary.keys()].sort().map(category => ({
        category, tags: [...dictionary.get(category)!].sort(),
    }));
    const scoresByItemId = Object.fromEntries([...scores].map(([id, values]) => [
        id, categories.flatMap(({ category, tags }) => tags.map(tag =>
            (values[category]?.[tag] ?? 0).toString(36).padStart(2, "0"),
        )).join(""),
    ]));
    return { minimumScore, categories, scoresByItemId };
}

function decodeScores(config: DistractorConfig, id: string): TagScores | undefined {
    const encoded = Object.hasOwn(config.scoresByItemId, id) ? config.scoresByItemId[id] : undefined;
    if (typeof encoded !== "string") return;
    let index = 0;
    const scores = Object.fromEntries(config.categories.map(({ category, tags }) => [
        category, Object.fromEntries(tags.map(tag => {
            const value = Number.parseInt(encoded.slice(index, index + 2), 36);
            index += 2;
            return [tag, value];
        })),
    ]));
    if (index !== encoded.length || !parseScores(scores)) return;
    return scores;
}

export function getSimilarAnswers(
    item: Item, items: readonly Item[], config?: DistractorConfig,
): Set<string> {
    const result = new Set<string>();
    if (!config || !Number.isFinite(config.minimumScore)) return result;
    const query = decodeScores(config, item.id);
    if (!query || !hasActiveTagScores(query)) return result;
    for (const candidate of items) {
        if (candidate.id === item.id || !candidate.answer.trim() || candidate.answer === item.answer) continue;
        const tags = decodeScores(config, candidate.id);
        if (tags && hasActiveTagScores(tags) &&
            matchScore(query, tags) >= config.minimumScore) result.add(candidate.answer);
    }
    return result;
}

// Call only after the ordinary room lookup has authorized access. The caller's
// existing RLS-scoped client is used for online play; no visibility filter.
export async function loadRoomDistractorConfig(
    roomId: string,
    items: readonly Item[],
    readPage: (offset: number, signal: AbortSignal) => Promise<readonly DistractorTagRow[]>,
    env: FlagEnvironment,
): Promise<DistractorConfig | undefined> {
    try {
        if (items.length < 2) return;
        const deadline = AbortSignal.timeout(3000);
        const rows: DistractorTagRow[] = [];
        for (let offset = 0; ; offset += DISTRACTOR_PAGE_SIZE) {
            if (deadline.aborted) return;
            const page = await readPage(offset, deadline);
            rows.push(...page);
            if (page.length < DISTRACTOR_PAGE_SIZE) break;
        }
        const config = buildDistractorConfig(items, rows);
        if (!config || deadline.aborted) return;
        return { ...config, minimumScore: await fetchThreshold(roomId, env, deadline) };
    } catch {
        // Missing migrations, RLS denial, network failures and untagged rooms
        // all fall back to the original random choice generation.
        return;
    }
}
