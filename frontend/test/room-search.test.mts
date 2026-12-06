import assert from "node:assert/strict";
import test from "node:test";
import { createKeywordScorer, createSearchRequest, rankRoomMatches, matchScore, parseRoomTagScores } from "../lib/room/search";
import { createExamSearchScorer } from "../lib/room/exam-search";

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

test("keyword coverage normalizes width and case and counts distinct terms", () => {
    const score = createKeywordScorer("ＥＴＢ 世界史 ETB");
    assert.equal(score(["etb", null]), 0.5);
    assert.equal(score(["etb", "日本の世界史教材"]), 1);
});

test("hybrid ranking combines normalized Jev and keyword scores across all rooms", () => {
    const rooms = [
        { id: "semantic", semantic: -1, keyword: 0 },
        { id: "both", semantic: -2, keyword: 0.5 },
        { id: "name", semantic: -3, keyword: 1 },
    ];
    assert.deepEqual(rankRoomMatches(rooms), ["name", "both", "semantic"]);
    assert.deepEqual(rankRoomMatches(rooms.map(room => ({ ...room, semantic: 0 }))),
        ["name", "both", "semantic"]);
});

test("検定対策英単語 prioritizes exam preparation over ordinary vocabulary", () => {
    const score = createExamSearchScorer("検定対策英単語");
    assert.ok(score);
    const ordinary = score({ title: "英単語 Lesson 5", explanation: "学校の単語テスト" });
    const preparation = score({ title: "英検準1級 頻出英単語", explanation: null });
    assert.deepEqual(rankRoomMatches([
        { id: "ordinary", semantic: 0, ...ordinary },
        { id: "exam", semantic: -1, ...preparation },
    ]), ["exam", "ordinary"]);
    assert.equal(createExamSearchScorer("英単語"), null);
    assert.equal(createExamSearchScorer("仮説検定"), null);
});

test("same exam and grade rank first across aliases and full-width digits", () => {
    const score = createExamSearchScorer("英検 準１級 単語");
    assert.ok(score);
    const candidates = [
        { id: "other-exam", title: "漢検準1級 単語", explanation: null, semantic: 0 },
        { id: "wrong-grade", title: "英検1級 単語", explanation: null, semantic: -1 },
        { id: "unspecified", title: "英検対策 単語", explanation: null, semantic: -2 },
        { id: "exact", title: "語彙の練習", explanation: "実用英語技能検定の準1級向け", semantic: -3 },
    ];
    const scores = candidates.map(room => ({ ...room, ...score(room) }));
    assert.deepEqual(rankRoomMatches(scores), ["exact", "unspecified", "other-exam", "wrong-grade"]);
    assert.deepEqual(scores.map(({ priority }) => priority), [0, 0, 1, 2]);
});
