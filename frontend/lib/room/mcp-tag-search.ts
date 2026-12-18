import type { RoomTagMaster, RoomTagScores } from "./search";

const weights = Array.from({ length: 11 }, (_, index) => index / 10);

// Escape the delimiter and escape character independently in each segment.
const escapeSegment = (value: string) =>
    value.replaceAll("%", "%25").replaceAll("/", "%2F");
const tagKey = (category: string, tag: string) =>
    escapeSegment(category) + "/" + escapeSegment(tag);

// The database may contain distinct raw category names that normalize to
// the same category. Reject ambiguity before building either schema or scores.
export function assertUniqueMcpTagCategories(master: RoomTagMaster): void {
    const seen = new Set<string>();
    for (const { category } of master) {
        if (seen.has(category))
            throw new Error("Duplicate normalized tag category: " + category);
        seen.add(category);
    }
}

export function mcpTagProperties(master: RoomTagMaster) {
    assertUniqueMcpTagCategories(master);
    return Object.fromEntries(
        master.flatMap(({ category, tags, question_template }) =>
            tags.map(
                (tag) =>
                    [
                        tagKey(category, tag),
                        {
                            type: "number" as const,
                            enum: weights,
                            description: question_template.replaceAll(
                                "{{tag}}",
                                () => tag,
                            ),
                        },
                    ] as const,
            ),
        ),
    );
}

/** Validate the shape and numeric weights before any database read. */
export function validateMcpTagWeights(value: unknown) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("tags must be an object.");
    }
    const entries: Array<[string, number]> = [];
    for (const [key, weight] of Object.entries(value)) {
        if (typeof weight !== "number" || !weights.includes(weight)) {
            throw new Error(
                "Tag weights must be 0.0–1.0 in increments of 0.1.",
            );
        }
        if (weight > 0) entries.push([key, weight]);
    }
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries);
}

/** New searches must validate every provided key, even zero weights. */
export function parseMcpTags(value: unknown, master: RoomTagMaster) {
    const active = validateMcpTagWeights(value);
    const known = mcpTagProperties(master);
    for (const key of Object.keys(value as object)) {
        if (!Object.hasOwn(known, key)) throw new Error("Unknown tag: " + key);
    }
    const nested: RoomTagScores = Object.fromEntries(
        master.map(({ category, tags }) => [
            category,
            Object.fromEntries(
                tags.flatMap((tag) => {
                    const key = tagKey(category, tag);
                    return Object.hasOwn(active, key)
                        ? [[tag, active[key]]]
                        : [];
                }),
            ),
        ]),
    );
    return { active, nested };
}

export function mcpSearchIdentity(
    query: string,
    active: Record<string, number>,
) {
    const entries = Object.entries(active).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
    );
    // Preserve the legacy keyword-only cache key. A tuple distinguishes a tag
    // search from even a keyword containing the identical serialized text.
    return entries.length ? ([query, entries] as const) : query;
}
