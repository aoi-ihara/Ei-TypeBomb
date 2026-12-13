export type TagScores = Record<string, Record<string, number>>;

const own = <T>(
    record: Record<string, T> | undefined,
    key: string,
): T | undefined =>
    record && Object.prototype.hasOwnProperty.call(record, key)
        ? record[key]
        : undefined;

const clean = (value: number) => Math.max(0, value - 15) / 84;
const minimumCategoryMass = 0.3;
export const MATCH_SCORE_EPSILON = 0.01;

const categoryMass = (tags: Record<string, number>) =>
    Object.values(tags).reduce((total, value) => total + clean(value), 0);

function logOverlapScore(
    query: TagScores,
    room: TagScores,
    scoreOverlap: (overlap: number, category: string) => number,
) {
    let score = 0;
    for (const [category, tags] of Object.entries(query)) {
        const entries = Object.entries(tags);
        const sum = categoryMass(tags);
        if (sum < minimumCategoryMass) continue;
        let overlap = 0;
        for (const [tag, value] of entries) {
            overlap +=
                (clean(value) / sum) *
                clean(own(own(room, category), tag) ?? 0);
        }
        score += scoreOverlap(overlap, category);
    }
    return score;
}

// The same directional, weighted log-overlap used by room search.
export function matchScore(
    query: TagScores,
    room: TagScores,
    weights: Record<string, number> = {},
) {
    return logOverlapScore(
        query,
        room,
        (overlap, category) =>
            (own(weights, category) ?? 1) *
            Math.log(overlap + MATCH_SCORE_EPSILON),
    );
}

export function unitWeightSimilarity(
    query: TagScores,
    candidate: TagScores,
    categoryCount: number,
) {
    const sum = logOverlapScore(query, candidate, (overlap) =>
        Math.log1p(overlap / MATCH_SCORE_EPSILON),
    );
    return Math.min(1, MATCH_SCORE_EPSILON * Math.expm1(sum / categoryCount));
}

export function hasActiveTagScores(scores: TagScores): boolean {
    return Object.values(scores).some(
        (tags) => categoryMass(tags) >= minimumCategoryMass,
    );
}

export function activeCategoryCount(scores: TagScores): number {
    return Object.values(scores).filter(
        (tags) => categoryMass(tags) >= minimumCategoryMass,
    ).length;
}

// MCP inputs express explicit importance, not Jev confidence. Apply the
// noise floor only to stored room scores; never discard a positive input.
export function explicitTagMatchScore(
    query: TagScores,
    room: TagScores,
    weights: Record<string, number> = {},
) {
    let score = 0;
    for (const [category, tags] of Object.entries(query)) {
        const mass = Object.values(tags).reduce((sum, value) => sum + value, 0);
        if (mass <= 0) continue;
        let overlap = 0;
        for (const [tag, value] of Object.entries(tags)) {
            overlap +=
                (value / mass) * clean(own(own(room, category), tag) ?? 0);
        }
        score +=
            mass *
            (own(weights, category) ?? 1) *
            Math.log1p(overlap / MATCH_SCORE_EPSILON);
    }
    return score;
}
