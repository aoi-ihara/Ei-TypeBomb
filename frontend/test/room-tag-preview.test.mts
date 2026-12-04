import assert from "node:assert/strict";
import { test } from "node:test";
import {
    ROOM_TAGS,
    createRoomTagRequest,
    parseRoomTagScores,
    roomTagInputSchema,
    roomTagScoresSchema,
} from "../lib/room/room-tag-preview";

test("Jev receives only the requested room content and three independent questions", () => {
    const input = roomTagInputSchema.parse({
        title: "コロイドの練習",
        explanation: "化学",
        words: [{ prompt: "分散質とは？", answer: "分散される物質", id: "discard" }],
    });
    const request = createRoomTagRequest(input);
    assert.equal(request.model, "jev-latest");
    assert.deepEqual(request.state, {
        title: "コロイドの練習",
        explanation: "化学",
        words: [{ prompt: "分散質とは？", answer: "分散される物質" }],
    });
    assert.deepEqual(Object.keys(request.questions), ["japanese", "english", "colloid"]);
    assert.ok(Object.values(request.questions).every((question) => question.type === "noul"));
    assert.deepEqual(ROOM_TAGS, ["国語", "英語", "コロイド"]);
});

test("probabilities become independent integer scores in the 0–99 range", () => {
    const scores = parseRoomTagScores({
        answers: {
            japanese: { noul: 0 },
            english: { noul: 0.5 },
            colloid: { noul: 1 },
        },
    });
    assert.deepEqual(scores, { 国語: 0, 英語: 50, コロイド: 99 });
    assert.ok(roomTagScoresSchema.safeParse(scores).success);
});

test("invalid or missing probabilities never produce partial scores", () => {
    for (const value of [-0.01, 1.01, "0.5", null, NaN]) {
        assert.throws(() => parseRoomTagScores({
            answers: {
                japanese: { noul: value },
                english: { noul: 0.5 },
                colloid: { noul: 1 },
            },
        }));
    }
    assert.throws(() => parseRoomTagScores({ answers: { japanese: { noul: 0 } } }));
    assert.equal(roomTagInputSchema.safeParse({ title: "test", explanation: "", words: [], roomId: "not allowed" }).success, false);
    assert.equal(roomTagScoresSchema.safeParse({ 国語: 100, 英語: 0, コロイド: 99 }).success, false);
});
