import { z } from "zod";
export { createKeywordScorer } from "./keyword-search";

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

export function createSearchRequest(
    query: string,
    master: RoomTagMaster,
    prompts: { instructions: string; task: string },
) {
    // Opaque request-local IDs avoid collisions between category/tag names.
    // Preserve the master names for reconstruction of the nested JSON result.
    const entries = master
        .flatMap(({ category, tags, question_template: questionTemplate }) =>
            [...new Set(tags)].map((tag) => ({
                category,
                tag,
                question: questionTemplate.replaceAll("{{tag}}", () => tag),
            })),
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

export {
    matchScore,
    explicitTagMatchScore,
} from "../../../backend/shared/tag-similarity";

export function rankRoomMatches(
    rooms: {
        id: string;
        semantic: number;
        keyword: number;
        priority?: number;
    }[],
) {
    let min = Infinity;
    let max = -Infinity;
    for (const room of rooms) {
        min = Math.min(min, room.semantic);
        max = Math.max(max, room.semantic);
    }
    return rooms
        .map((room) => {
            const semantic =
                max > min ? (room.semantic - min) / (max - min) : 0;
            return {
                id: room.id,
                priority: room.priority ?? 0,
                score: 0.4 * semantic + 0.6 * room.keyword,
            };
        })
        .sort((a, b) => b.priority - a.priority || b.score - a.score)
        .map((room) => room.id);
}
