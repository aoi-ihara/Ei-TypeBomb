import type { Item } from "./types";
import {
    activeCategoryCount,
    hasActiveTagScores,
    unitWeightSimilarity,
    type TagScores,
} from "./tag-similarity";

export const DISTRACTOR_FLAG = "etb-distractor-selection";
export const DEFAULT_SIMILARITY_STRENGTH = 5;

type Category = { category: string; tags: string[] };

// Store one dictionary and compact scores rather than repeating 64 tag names
// in every replicated online room snapshot.
export type DistractorConfig = {
    // Snapshots created before weighted selection omit this field.
    similarityStrength?: number;
    categories: Category[];
    scoresByItemId: Record<string, string>;
};

export const DISTRACTOR_TAG_VIEW = "current_item_distractor_tags";
export const DISTRACTOR_TAG_COLUMNS =
    "id,source_item_id,question,answer,tags_json,tags_version,edit_version,tags_master_signature";
export const DISTRACTOR_PAGE_SIZE = 500;

export type DistractorTagRow = {
    id: string;
    source_item_id: string | null;
    question: string;
    answer: string;
    tags_json: unknown;
    tags_master_signature: string;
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
    if (
        !entries.length ||
        !entries.every(
            ([, tags]) =>
                isRecord(tags) &&
                Object.values(tags).every(
                    (score) =>
                        typeof score === "number" &&
                        Number.isInteger(score) &&
                        score >= 0 &&
                        score <= 99,
                ),
        )
    )
        return;
    return value as TagScores;
}

function validatedStrength(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? value
        : DEFAULT_SIMILARITY_STRENGTH;
}

export function similarityStrengthFromPayload(payload: unknown): number {
    if (typeof payload === "string") {
        try {
            payload = JSON.parse(payload);
        } catch {
            return DEFAULT_SIMILARITY_STRENGTH;
        }
    }
    if (!isRecord(payload)) return DEFAULT_SIMILARITY_STRENGTH;
    return validatedStrength(payload.similarityStrength);
}

export function similarityStrengthFromFlagResponse(response: unknown): number {
    if (!isRecord(response) || response.errorsWhileComputingFlags === true)
        return DEFAULT_SIMILARITY_STRENGTH;
    const detail = isRecord(response.flags)
        ? response.flags[DISTRACTOR_FLAG]
        : undefined;
    if (isRecord(detail)) {
        if (detail.enabled !== true) return DEFAULT_SIMILARITY_STRENGTH;
        if (isRecord(detail.metadata) && detail.metadata.payload != null)
            return similarityStrengthFromPayload(detail.metadata.payload);
    }
    const legacy = isRecord(response.featureFlags)
        ? response.featureFlags[DISTRACTOR_FLAG]
        : undefined;
    const legacyEnabled =
        legacy === true || (typeof legacy === "string" && legacy.length > 0);
    if (legacy === false || (!isRecord(detail) && !legacyEnabled))
        return DEFAULT_SIMILARITY_STRENGTH;
    return similarityStrengthFromPayload(
        isRecord(response.featureFlagPayloads)
            ? response.featureFlagPayloads[DISTRACTOR_FLAG]
            : undefined,
    );
}

async function fetchSimilarityStrength(
    roomId: string,
    env: FlagEnvironment,
    signal: AbortSignal,
): Promise<number> {
    const token =
        env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN || env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!token) return DEFAULT_SIMILARITY_STRENGTH;
    try {
        // Assignment is room-scoped, not player-scoped, so all online players
        // and replacement servers agree. Do not send room content or its raw ID.
        const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(roomId),
        );
        const roomKey = Array.from(new Uint8Array(digest), (n) =>
            n.toString(16).padStart(2, "0"),
        ).join("");
        const host = (
            env.POSTHOG_HOST ||
            env.NEXT_PUBLIC_POSTHOG_HOST ||
            "https://us.i.posthog.com"
        ).replace(/\/$/, "");
        const response = await fetch(host + "/flags?v=2", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                token,
                distinct_id: "etb-distractor-room:" + roomKey,
            }),
            signal,
            cache: "no-store",
        });
        return response.ok
            ? similarityStrengthFromFlagResponse(await response.json())
            : DEFAULT_SIMILARITY_STRENGTH;
    } catch {
        return DEFAULT_SIMILARITY_STRENGTH;
    }
}

export function buildDistractorConfig(
    items: readonly Item[],
    rows: readonly DistractorTagRow[],
    similarityStrength = DEFAULT_SIMILARITY_STRENGTH,
): DistractorConfig | undefined {
    const byId = new Map(items.map((item) => [item.id, item]));
    const scores = new Map<string, TagScores>();
    const dictionary = new Map<string, Set<string>>();
    for (const row of rows) {
        const id = row.source_item_id ?? row.id;
        const item = byId.get(id);
        // The playable JSON uses source_item_id when present. Reject outdated
        // analysis or a row changed between the two database reads.
        if (
            !item ||
            row.question !== item.prompt ||
            row.answer !== item.answer ||
            row.tags_version == null ||
            row.tags_version !== row.edit_version
        )
            continue;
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
    const categories = [...dictionary.keys()].sort().map((category) => ({
        category,
        tags: [...dictionary.get(category)!].sort(),
    }));
    const scoresByItemId = Object.fromEntries(
        [...scores].map(([id, values]) => [
            id,
            categories
                .flatMap(({ category, tags }) =>
                    tags.map((tag) =>
                        (values[category]?.[tag] ?? 0)
                            .toString(36)
                            .padStart(2, "0"),
                    ),
                )
                .join(""),
        ]),
    );
    return {
        similarityStrength: validatedStrength(similarityStrength),
        categories,
        scoresByItemId,
    };
}

function decodeScores(
    config: DistractorConfig,
    id: string,
): TagScores | undefined {
    const encoded = Object.hasOwn(config.scoresByItemId, id)
        ? config.scoresByItemId[id]
        : undefined;
    if (typeof encoded !== "string") return;
    let index = 0;
    const scores = Object.fromEntries(
        config.categories.map(({ category, tags }) => [
            category,
            Object.fromEntries(
                tags.map((tag) => {
                    const value = Number.parseInt(
                        encoded.slice(index, index + 2),
                        36,
                    );
                    index += 2;
                    return [tag, value];
                }),
            ),
        ]),
    );
    if (index !== encoded.length || !parseScores(scores)) return;
    return scores;
}

export function sampleWeightedDistractors(
    item: Item,
    items: readonly Item[],
    count: number,
    random: () => number,
    config?: DistractorConfig,
): string[] | undefined {
    if (!config || count < 1) return;
    const strength = validatedStrength(config.similarityStrength);
    if (strength === 0) return;
    const query = decodeScores(config, item.id);
    const categoryCount = query ? activeCategoryCount(query) : 0;
    if (!query || categoryCount === 0) return;

    const scores = new Map<string, number>();
    let hasTaggedCandidate = false;
    for (const candidate of items) {
        if (
            candidate.id === item.id ||
            !candidate.answer.trim() ||
            candidate.answer === item.answer
        )
            continue;
        const tags = decodeScores(config, candidate.id);
        let similarity = 0;
        if (tags && hasActiveTagScores(tags)) {
            hasTaggedCandidate = true;
            similarity = unitWeightSimilarity(query, tags, categoryCount);
        }
        // One draw per displayed answer, using its best matching item.
        scores.set(
            candidate.answer,
            Math.max(scores.get(candidate.answer) ?? 0, similarity),
        );
    }
    if (!hasTaggedCandidate || scores.size <= count) return;

    const ranked = Array.from(scores, ([answer, similarity]) => {
        const uniform = Math.min(
            1 - Number.EPSILON,
            Math.max(Number.MIN_VALUE, random()),
        );
        return { answer, similarity, noise: -Math.log(-Math.log(uniform)) };
    });
    // Compare strength × similarity + Gumbel noise without rounding away the
    // noise for equally similar answers at very large strengths.
    ranked.sort(
        (a, b) =>
            (b.similarity - a.similarity) * strength + (b.noise - a.noise),
    );
    return ranked.slice(0, count).map(({ answer }) => answer);
}

// Call only after the ordinary room lookup has authorized access. The caller's
// existing RLS-scoped client is used for online play; no visibility filter.
export async function loadRoomDistractorConfig(
    roomId: string,
    items: readonly Item[],
    readPage: (
        offset: number,
        signal: AbortSignal,
    ) => Promise<readonly DistractorTagRow[]>,
    env: FlagEnvironment,
    onFailure?: (error: unknown) => void,
): Promise<DistractorConfig | undefined> {
    try {
        if (items.length < 2) return;
        const deadline = AbortSignal.timeout(3000);
        const rows: DistractorTagRow[] = [];
        let signature: string | undefined;
        for (let offset = 0; ; offset += DISTRACTOR_PAGE_SIZE) {
            if (deadline.aborted) throw new Error("Distractor lookup timeout");
            const page = await readPage(offset, deadline);
            for (const row of page) {
                // Each page contains only current scores. If the master changes
                // mid-read, discard the incomplete snapshot.
                signature ??= row.tags_master_signature;
                if (!signature || row.tags_master_signature !== signature)
                    return;
                rows.push(row);
            }
            if (page.length < DISTRACTOR_PAGE_SIZE) break;
        }
        const config = buildDistractorConfig(items, rows);
        if (deadline.aborted) throw new Error("Distractor lookup timeout");
        if (!config) return;
        return {
            ...config,
            similarityStrength: await fetchSimilarityStrength(
                roomId,
                env,
                deadline,
            ),
        };
    } catch (error) {
        // Expected untagged rooms return above. Report operational failures only.
        try { onFailure?.(error); } catch { /* reporting is best effort */ }
        // Preserve the original random choice generation.
        return;
    }
}
