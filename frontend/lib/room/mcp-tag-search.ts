import type { RoomTagMaster, RoomTagScores } from "./search";

const weights = Array.from({ length: 11 }, (_, index) => index / 10);

export function mcpTagProperties(master: RoomTagMaster) {
    return Object.fromEntries(master.flatMap(({ category, tags, question_template }) =>
        tags.map(tag => [category + "/" + tag, {
            type: "number" as const,
            enum: weights,
            description: question_template.replaceAll("{{tag}}", () => tag),
        }] as const)));
}

/** Validate even zero-weight keys; normalize order for pagination identity. */
export function parseMcpTags(value: unknown, master: RoomTagMaster) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("tags must be an object.");
    }
    const known = mcpTagProperties(master);
    const entries: Array<[string, number]> = [];
    for (const [key, weight] of Object.entries(value)) {
        if (!Object.hasOwn(known, key)) throw new Error("Unknown tag: " + key);
        if (typeof weight !== "number" || !weights.includes(weight)) {
            throw new Error("Tag weights must be 0.0–1.0 in increments of 0.1.");
        }
        if (weight > 0) entries.push([key, weight]);
    }
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const active = Object.fromEntries(entries);
    const nested: RoomTagScores = Object.fromEntries(master.map(({ category, tags }) => [
        category, Object.fromEntries(tags.flatMap(tag => {
            const key = category + "/" + tag;
            return Object.hasOwn(active, key) ? [[tag, active[key]]] : [];
        })),
    ]));
    return { active, nested };
}

export function mcpSearchIdentity(query: string, active: Record<string, number>) {
    return JSON.stringify([query, Object.entries(active).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]);
}
