export type TagScores = Record<string, Record<string, number>>;

const clean = (value: number) => Math.max(0, value - 15) / 84;
const minimumCategoryMass = 0.3;
export const MATCH_SCORE_EPSILON = 0.01;

const categoryMass = (tags: Record<string, number>) =>
    Object.values(tags).reduce((total, value) => total + clean(value), 0);

// The same directional, weighted log-overlap used by room search.
export function matchScore(query: TagScores, room: TagScores, weights: Record<string, number> = {}) {
    let score = 0;
    for (const [category, tags] of Object.entries(query)) {
        const entries = Object.entries(tags);
        const sum = categoryMass(tags);
        if (sum < minimumCategoryMass) continue;
        let overlap = 0;
        for (const [tag, value] of entries) {
            overlap += (clean(value) / sum) * clean(room[category]?.[tag] ?? 0);
        }
        score += (weights[category] ?? 1) * Math.log(overlap + MATCH_SCORE_EPSILON);
    }
    return score;
}

export function hasActiveTagScores(scores: TagScores): boolean {
    return Object.values(scores).some(tags => categoryMass(tags) >= minimumCategoryMass);
}

export function activeCategoryCount(scores: TagScores): number {
    return Object.values(scores).filter(tags => categoryMass(tags) >= minimumCategoryMass).length;
}
