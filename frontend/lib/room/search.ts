import { z } from "zod";
import { normalizeSearchText } from "./exam-search";

export const roomTagMasterSchema = z.array(
    z.object({
        question_template: z.string().includes("{{tag}}"),
        category: z.string().trim().min(1),
        weight: z.number().nonnegative(),
        tags: z.array(z.string().trim().min(1)),
    }),
);

export type RoomTagMaster = z.infer<typeof roomTagMasterSchema>;

export const roomTagScoresSchema = z.record(
    z.string(),
    z.record(z.string(), z.number().int().min(0).max(99)),
);
export type RoomTagScores = z.infer<typeof roomTagScoresSchema>;

const responseSchema = z.object({
    answers: z.record(z.string(), z.object({ noul: z.number().min(0).max(1) })),
});

export function createSearchRequest(query: string, master: RoomTagMaster, prompts: { instructions: string; task: string }) {
    // Opaque request-local IDs avoid collisions between category/tag names.
    // Preserve the master names for reconstruction of the nested JSON result.
    const entries = master
        .flatMap(({ category, tags, question_template }) =>
            [...new Set(tags)].map((tag) => ({ category, tag, question: question_template.replaceAll("{{tag}}", () => tag) })),
        )
        .map((entry, index) => ({ ...entry, id: `q${index}` }));

    if (!entries.length) throw new Error("Empty tag master");

    const request = {
        model: "jev-latest",
        state: {
            instructions: prompts.instructions,
            query,
            task: prompts.task,
        },
        questions: Object.fromEntries(
            entries.map(({ id, question }) => [
                id,
                {
                    type: "noul" as const,
                    instructions: question,
                },
            ]),
        ),
    };

    return { request, entries };
}

export function parseRoomTagScores(
    value: unknown,
    entries: ReturnType<typeof createSearchRequest>["entries"],
): RoomTagScores {
    const { answers } = responseSchema.parse(value);
    if (Object.keys(answers).length !== entries.length) {
        throw new Error("Unexpected Jev answer count");
    }

    const categories = new Map<string, Map<string, number>>();
    for (const { id, category, tag } of entries) {
        if (!Object.hasOwn(answers, id)) throw new Error("Missing Jev answer");
        const score = Math.round(answers[id].noul * 99);
        let tags = categories.get(category);
        if (!tags) {
            tags = new Map();
            categories.set(category, tags);
        }
        tags.set(tag, score);
    }

    return Object.fromEntries(
        [...categories].map(([category, tags]) => [
            category,
            Object.fromEntries(tags),
        ]),
    );
}

export function matchScore(query: RoomTagScores, room: RoomTagScores, weights: Record<string, number> = {}) {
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

export function createKeywordScorer(query: string) {
    const terms = [...new Set(normalizeSearchText(query).split(/\s+/).filter(Boolean))];
    return (fields: (string | null)[]) => {
        if (!terms.length) return 0;
        const text = fields.map(field => normalizeSearchText(field ?? ""));
        const matches = terms.filter(term => text.some(field => field.includes(term)));
        return matches.length / terms.length;
    };
}

export function rankRoomMatches(rooms: { id: string; semantic: number; keyword: number; priority?: number }[]) {
    let min = Infinity;
    let max = -Infinity;
    for (const room of rooms) {
        min = Math.min(min, room.semantic);
        max = Math.max(max, room.semantic);
    }
    return rooms.map(room => {
        const semantic = max > min ? (room.semantic - min) / (max - min) : 0;
        return { id: room.id, priority: room.priority ?? 0, score: 0.4 * semantic + 0.6 * room.keyword };
    }).sort((a, b) => b.priority - a.priority || b.score - a.score).map(room => room.id);
}
