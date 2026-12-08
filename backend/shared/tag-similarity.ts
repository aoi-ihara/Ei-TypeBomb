export type TagScores = Record<string, Record<string, number>>;

// The same directional, weighted log-overlap used by room search.
export function matchScore(query: TagScores, room: TagScores, weights: Record<string, number> = {}) {
    const clean = (value: number) => Math.max(0, value - 15) / 84;
    let score = 0;
    for (const [category, tags] of Object.entries(query)) {
        const entries = Object.entries(tags);
        const sum = entries.reduce((total, [, value]) => total + clean(value), 0);
        if (sum < 0.3) continue;
        let overlap = 0;
        for (const [tag, value] of entries) {
            overlap += (clean(value) / sum) * clean(room[category]?.[tag] ?? 0);
        }
        score += (weights[category] ?? 1) * Math.log(overlap + 0.01);
    }
    return score;
}

export function hasActiveTagScores(scores: TagScores): boolean {
    return Object.values(scores).some(tags =>
        Object.values(tags).reduce((sum, value) => sum + Math.max(0, value - 15) / 84, 0) >= 0.3,
    );
}
