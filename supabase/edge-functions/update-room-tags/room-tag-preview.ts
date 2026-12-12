import { z } from "npm:zod@4.6.7";

export const roomTagInputSchema = z
    .object({
        roomId: z.uuid(),
    })
    .strict();

export const roomTagContentSchema = z.object({
    title: z.string(),
    explanation: z.string(),
    items: z.array(z.object({ prompt: z.string(), answer: z.string() })),
});

export type RoomTagContent = z.infer<typeof roomTagContentSchema>;

export const roomTagMasterSchema = z.array(
    z.object({
        category: z.string().trim().min(1),
        question_template: z.string().includes("{{tag}}"),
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

const escapeItem = (value: string) => value.replace(/[\\/,]/g, "\\$&");

const maxSampleItems = 16;

function sampleItems<T>(items: T[]): T[] {
    if (items.length <= maxSampleItems) return items;

    // Partial Fisher-Yates shuffle: uniformly sample without replacement.
    const sample = [...items];
    for (let i = 0; i < maxSampleItems; i++) {
        const j = i + Math.floor(Math.random() * (sample.length - i));
        [sample[i], sample[j]] = [sample[j], sample[i]];
    }
    return sample.slice(0, maxSampleItems);
}

export function createRoomTagRequest(
    input: RoomTagContent,
    master: RoomTagMaster,
    instructions: string,
) {
    if (!instructions.trim()) throw new Error("Missing tag creation prompt");

    // Opaque request-local IDs avoid collisions between category/tag names.
    // Preserve the master names for reconstruction of the nested JSON result.
    const entries = master
        .flatMap(({ category, tags, question_template }) =>
            [...new Set(tags)].map((tag) => ({
                category,
                tag,
                question: question_template.replaceAll("{{tag}}", () => tag),
            })),
        )
        .map((entry, index) => ({ ...entry, id: `q${index}` }));

    if (!entries.length) throw new Error("Empty tag master");

    const request = {
        model: "jev-latest",
        state: {
            instructions,
            title: input.title,
            explanation: input.explanation,
            items: sampleItems(input.items)
                .map(
                    ({ prompt, answer }) =>
                        `${escapeItem(prompt)}/${escapeItem(answer)}`,
                )
                .join(","),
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
    entries: ReturnType<typeof createRoomTagRequest>["entries"],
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
