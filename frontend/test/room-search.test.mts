import assert from "node:assert/strict";
import test from "node:test";
import { createSearchRequest, matchScore, parseRoomTagScores } from "../lib/room/search";

test("search maps Jev answers by question ID and rounds onto the room scale", () => {
    const { request, entries } = createSearchRequest("化学", [{
        category: "subject", weight: 1, tags: ["chemistry", "physics"], question_template: "Teach {{tag}}?",
    }], { instructions: "classification instructions", task: "managed search instructions" });
    assert.equal(request.state.task, "managed search instructions");
    assert.equal(request.state.instructions, "classification instructions");
    assert.equal(request.state.query, "化学");
    assert.equal(request.questions.q0.instructions, "Teach chemistry?");
    assert.deepEqual(parseRoomTagScores({ answers: { q1: { noul: 0 }, q0: { noul: 0.5 } } }, entries),
        { subject: { chemistry: 50, physics: 0 } });
});

test("floor, category threshold, missing tags and weighted log overlap", () => {
    const query = { weak: { x: 40 }, topic: { a: 99, b: 57, c: 15 }, subject: { x: 99 } };
    const actual = matchScore(query, { topic: { a: 99 } }, { topic: 2 });
    assert.ok(Math.abs(actual - (2 * Math.log(2 / 3 + 0.01) + Math.log(0.01))) < 1e-12);
});

test("a category weight can reverse which room ranks first", () => {
    const query = { topic: { colloids: 99 }, format: { typing: 99 } };
    const chemistry = { topic: { colloids: 99 }, format: { typing: 40 } };
    const typing = { topic: { colloids: 40 }, format: { typing: 99 } };
    for (const [topic, format] of [[1.5, 0.5], [0.5, 1.5]]) {
        const weights = { topic, format };
        assert.equal(matchScore(query, chemistry, weights) > matchScore(query, typing, weights), topic > format);
    }
});
