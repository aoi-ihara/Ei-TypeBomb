import assert from "node:assert/strict";
import test from "node:test";
import {
    mcpTagProperties,
    parseMcpTags,
    mcpSearchIdentity,
    assertUniqueMcpTagCategories,
} from "../lib/room/mcp-tag-search";
import {
    createKeywordScorer,
    createSearchRequest,
    rankRoomMatches,
    matchScore,
    parseRoomTagScores,
    explicitTagMatchScore,
    roomTagMasterSchema,
} from "../lib/room/search";
import {
    createExamSearchScorer,
    createRoomKeywordScorer,
    rankKeywordRooms,
} from "../lib/room/exam-search";
import { splitSearchKeywords } from "../lib/room/keyword-search";

test("search maps Jev answers by question ID and rounds onto the room scale", () => {
    const { request, entries } = createSearchRequest(
        "化学",
        [
            {
                category: "subject",
                weight: 1,
                tags: ["chemistry", "physics"],
                question_template: "Teach {{tag}}?",
            },
        ],
        {
            instructions: "classification instructions",
            task: "managed search instructions",
        },
    );
    assert.equal(request.state.task, "managed search instructions");
    assert.equal(request.state.instructions, "classification instructions");
    assert.equal(request.state.query, "化学");
    assert.equal(request.questions.q0.instructions, "Teach chemistry?");
    assert.deepEqual(
        parseRoomTagScores(
            { answers: { q1: { noul: 0 }, q0: { noul: 0.5 } } },
            entries,
        ),
        { subject: { chemistry: 50, physics: 0 } },
    );
});

test("floor, category threshold, missing tags and weighted log overlap", () => {
    const query = {
        weak: { x: 40 },
        topic: { a: 99, b: 57, c: 15 },
        subject: { x: 99 },
    };
    const actual = matchScore(query, { topic: { a: 99 } }, { topic: 2 });
    assert.ok(
        Math.abs(actual - (2 * Math.log(2 / 3 + 0.01) + Math.log(0.01))) <
            1e-12,
    );
});

test("a category weight can reverse which room ranks first", () => {
    const query = { topic: { colloids: 99 }, format: { typing: 99 } };
    const chemistry = { topic: { colloids: 99 }, format: { typing: 40 } };
    const typing = { topic: { colloids: 40 }, format: { typing: 99 } };
    for (const [topic, format] of [
        [1.5, 0.5],
        [0.5, 1.5],
    ]) {
        const weights = { topic, format };
        assert.equal(
            matchScore(query, chemistry, weights) >
                matchScore(query, typing, weights),
            topic > format,
        );
    }
});

test("keyword coverage normalizes width and case and counts distinct terms", () => {
    const score = createKeywordScorer("ＥＴＢ 世界史 ETB");
    assert.deepEqual(splitSearchKeywords("ＥＴＢ 世界史 ETB"), [
        "etb",
        "世界史",
    ]);
    assert.equal(score(["etb", null]), 0.425);
    assert.equal(score(["etb", "日本の世界史教材"]), 0.85);
});

test("hybrid ranking combines normalized Jev and keyword scores across all rooms", () => {
    const rooms = [
        { id: "semantic", semantic: -1, keyword: 0 },
        { id: "both", semantic: -2, keyword: 0.5 },
        { id: "name", semantic: -3, keyword: 1 },
    ];
    assert.deepEqual(rankRoomMatches(rooms), ["name", "both", "semantic"]);
    assert.deepEqual(
        rankRoomMatches(rooms.map((room) => ({ ...room, semantic: 0 }))),
        ["name", "both", "semantic"],
    );
});

test("検定対策英単語 prioritizes exam preparation over ordinary vocabulary", () => {
    const score = createExamSearchScorer("検定対策英単語");
    assert.ok(score);
    const ordinary = score({
        title: "英単語 Lesson 5",
        explanation: "学校の単語テスト",
    });
    const preparation = score({
        title: "英検準1級 頻出英単語",
        explanation: null,
    });
    assert.deepEqual(
        rankRoomMatches([
            { id: "ordinary", semantic: 0, ...ordinary },
            { id: "exam", semantic: -1, ...preparation },
        ]),
        ["exam", "ordinary"],
    );
    assert.equal(createExamSearchScorer("英単語"), null);
    assert.equal(createExamSearchScorer("仮説検定"), null);
});

test("same exam and grade rank first across aliases and full-width digits", () => {
    const score = createExamSearchScorer("英検 準１級 単語");
    assert.ok(score);
    const candidates = [
        {
            id: "other-exam",
            title: "漢検準1級 単語",
            explanation: null,
            semantic: 0,
        },
        {
            id: "wrong-grade",
            title: "英検1級 単語",
            explanation: null,
            semantic: -1,
        },
        {
            id: "unspecified",
            title: "英検対策 単語",
            explanation: null,
            semantic: -2,
        },
        {
            id: "exact",
            title: "語彙の練習",
            explanation: "実用英語技能検定の準1級向け",
            semantic: -3,
        },
    ];
    const scores = candidates.map((room) => ({ ...room, ...score(room) }));
    assert.deepEqual(rankRoomMatches(scores), [
        "exact",
        "unspecified",
        "other-exam",
        "wrong-grade",
    ]);
    assert.deepEqual(
        scores.map(({ priority }) => priority),
        [0, 0, 1, 2],
    );
});

test("Japanese queries are segmented without whitespace and stop words are removed", () => {
    assert.deepEqual(splitSearchKeywords("高校英語単語"), [
        "高校",
        "英語",
        "単語",
    ]);
    assert.deepEqual(splitSearchKeywords("高校生向けの英単語"), [
        "高校生",
        "英単語",
    ]);
    assert.deepEqual(splitSearchKeywords("Ｃ＋＋入門"), ["c++", "入門"]);
    assert.deepEqual(splitSearchKeywords("の"), ["の"]);
});

test("lexical ranking rewards title and contiguous compounds over scattered matches", () => {
    const score = createRoomKeywordScorer("高校英語単語");
    const exact = score({ title: "高校英語単語" }).keyword;
    const scattered = score({ title: "高校の単語と英語" }).keyword;
    const explanation = score({
        title: "教材",
        explanation: "高校英語単語",
    }).keyword;
    const partial = score({ title: "高校数学" }).keyword;
    assert.equal(exact, 1);
    assert.ok(
        exact > scattered && scattered > explanation && explanation > partial,
    );
    assert.equal(score({ title: "無関係" }).keyword, 0);
    const id = createRoomKeywordScorer("abc-123");
    assert.equal(id({ id: "abc-123" }).keyword, 0.1);
    assert.equal(id({ link: "abc-123" }).keyword, 0.3);
    assert.equal(id({ title: "ABC-123" }).keyword, 1);
    assert.equal(createRoomKeywordScorer("C++")({ title: "CSS" }).keyword, 0);
});

test("fallback uses the hybrid lexical scorer, excludes zero matches and keeps stable ties", () => {
    const rooms = [
        { id: "math", title: "数学" },
        { id: "desc", title: "教材", explanation: "高校英語単語" },
        { id: "first", title: "高校英語単語" },
        { id: "second", title: "高校英語単語" },
    ];
    assert.deepEqual(
        rankKeywordRooms("高校英語単語", rooms).map((room) => room.id),
        ["first", "second", "desc"],
    );
    assert.deepEqual(rankKeywordRooms("  ", rooms), rooms);
    const score = createRoomKeywordScorer("高校英語単語");
    assert.deepEqual(
        rankRoomMatches(
            rooms
                .filter((room) => score(room).keyword > 0)
                .map((room) => ({ id: room.id, semantic: 0, ...score(room) })),
        ),
        rankKeywordRooms("高校英語単語", rooms).map((room) => room.id),
    );
});

test("fallback preserves exam and grade priorities with unspaced remainder", () => {
    const rooms = [
        { id: "wrong", title: "英検2級 英単語" },
        { id: "general", title: "英検 英単語" },
        { id: "exact", title: "英検準1級 英単語" },
        { id: "other", title: "数学" },
    ];
    assert.deepEqual(
        rankKeywordRooms("英検準１級の英単語", rooms).map((room) => room.id),
        ["exact", "general", "wrong"],
    );
});

test("exam search matches later exam names and grades in the same field", () => {
    const score = createRoomKeywordScorer("英検準1級");
    assert.equal(score({ title: "漢検2級・英検準1級対策" }).priority, 2);
    assert.equal(score({ title: "英検2級・英検準1級対策" }).priority, 2);
    assert.equal(score({ title: "漢検2級・英検対策" }).priority, 1);
    assert.equal(score({ title: "漢検2級・英検2級対策" }).priority, 0);
});

test("exam search includes matching link and id without overriding exam priorities", () => {
    const score = createRoomKeywordScorer("toeic");
    assert.equal(score({ title: "ビジネス英語", link: "toeic" }).keyword, 0.3);
    assert.equal(score({ id: "toeic" }).keyword, 0.1);
    assert.deepEqual(
        rankKeywordRooms("toeic", [
            { id: "slug", link: "toeic", title: "ビジネス英語" },
            { id: "exam", title: "TOEIC対策" },
            { id: "unrelated", title: "数学" },
        ]).map((room) => room.id),
        ["exam", "slug"],
    );
});

const mcpMaster = [
    {
        category: "subject",
        tags: ["math", "english"],
        question_template: "Is it {{tag}}?",
        weight: 1,
    },
    {
        category: "topic",
        tags: ["calculus"],
        question_template: "Is it {{tag}}?",
        weight: 1,
    },
];

test("MCP tag schema and validation share the current master", () => {
    const properties = mcpTagProperties(mcpMaster);
    assert.deepEqual(
        properties["subject/math"].enum,
        [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
    );
    assert.equal(properties["subject/math"].description, "Is it math?");
    assert.deepEqual(
        parseMcpTags(
            { "subject/math": 0.1, "topic/calculus": 1, "subject/english": 0 },
            mcpMaster,
        ).active,
        { "subject/math": 0.1, "topic/calculus": 1 },
    );
    for (const invalid of [
        null,
        [],
        { "unknown/tag": 0 },
        { "subject/math": -0.1 },
        { "subject/math": 1.1 },
        { "subject/math": 0.15 },
        { "subject/math": "0.1" },
    ]) {
        assert.throws(() => parseMcpTags(invalid, mcpMaster));
    }
});

test("MCP weights preserve low positive values and cross-category importance", () => {
    const weak = parseMcpTags({ "subject/math": 0.1 }, mcpMaster).nested;
    assert.ok(explicitTagMatchScore(weak, { subject: { math: 99 } }) > 0);
    assert.equal(explicitTagMatchScore(weak, { subject: { math: 15 } }), 0);
    const mixed = parseMcpTags(
        { "subject/math": 0.1, "topic/calculus": 1 },
        mcpMaster,
    ).nested;
    assert.ok(
        explicitTagMatchScore(mixed, { topic: { calculus: 99 } }) >
            explicitTagMatchScore(mixed, { subject: { math: 99 } }),
    );
    assert.equal(
        explicitTagMatchScore(
            parseMcpTags({ "subject/math": 0 }, mcpMaster).nested,
            { subject: { math: 99 } },
        ),
        0,
    );
});

test("MCP page identity binds weights and keywords, but not object order or zero weights", () => {
    const a = parseMcpTags(
        { "subject/math": 0.1, "topic/calculus": 1 },
        mcpMaster,
    ).active;
    const b = parseMcpTags(
        { "topic/calculus": 1, "subject/english": 0, "subject/math": 0.1 },
        mcpMaster,
    ).active;
    assert.deepEqual(
        mcpSearchIdentity("test", a),
        mcpSearchIdentity("test", b),
    );
    assert.equal(mcpSearchIdentity("test", {}), "test");
    assert.notDeepEqual(
        mcpSearchIdentity("test", a),
        mcpSearchIdentity(JSON.stringify(mcpSearchIdentity("test", a)), {}),
    );
    assert.notDeepEqual(
        mcpSearchIdentity("test", a),
        mcpSearchIdentity("test", { ...b, "subject/math": 0.2 }),
    );
    assert.notDeepEqual(
        mcpSearchIdentity("test", a),
        mcpSearchIdentity("other", a),
    );
});

test("MCP tags rank matching rooms without keyword input", () => {
    const tags = parseMcpTags(
        { "subject/math": 0.2, "subject/english": 0.8 },
        mcpMaster,
    ).nested;
    const rooms = [
        { id: "math", scores: { subject: { math: 99, english: 0 } } },
        { id: "english", scores: { subject: { math: 0, english: 99 } } },
        { id: "unrelated", scores: { subject: { math: 0, english: 0 } } },
    ];
    const matches = rooms
        .map((room) => ({
            id: room.id,
            semantic: explicitTagMatchScore(tags, room.scores),
            keyword: 0,
        }))
        .filter((room) => room.semantic > 0);
    assert.deepEqual(rankRoomMatches(matches), ["english", "math"]);
});

test("MCP tag segments cannot collide through slash or percent characters", () => {
    const master = [
        {
            category: "a/b",
            tags: ["c"],
            question_template: "Is it {{tag}}?",
            weight: 1,
        },
        {
            category: "a",
            tags: ["b/c", "b%2Fc"],
            question_template: "Is it {{tag}}?",
            weight: 1,
        },
    ];
    assert.deepEqual(Object.keys(mcpTagProperties(master)), [
        "a%2Fb/c",
        "a/b%2Fc",
        "a/b%252Fc",
    ]);
    assert.deepEqual(parseMcpTags({ "a%2Fb/c": 0.1 }, master).nested, {
        "a/b": { c: 0.1 },
        a: {},
    });
    assert.throws(() => parseMcpTags({ "a/b/c": 0.1 }, master));
});

test("tag similarity ignores inherited categories, tags and weights", () => {
    const query = { constructor: { name: 99 }, topic: { toString: 99 } };
    assert.ok(Number.isFinite(matchScore(query, {}, {})));
    assert.equal(explicitTagMatchScore(query, {}, {}), 0);
    assert.equal(explicitTagMatchScore(query, { topic: {} }, {}), 0);
    assert.ok(
        explicitTagMatchScore(query, { constructor: { name: 99 } }, {}) > 0,
    );
});

test("MCP rejects duplicate categories after trimming the database master", () => {
    const master = roomTagMasterSchema.parse([
        {
            category: " a",
            tags: ["x"],
            question_template: "Is it {{tag}}?",
            weight: 1,
        },
        {
            category: "a",
            tags: ["y"],
            question_template: "Is it {{tag}}?",
            weight: 1,
        },
    ]);
    assert.throws(
        () => assertUniqueMcpTagCategories(master),
        /Duplicate normalized tag category/,
    );
    assert.throws(
        () => mcpTagProperties(master),
        /Duplicate normalized tag category/,
    );
    assert.throws(
        () => parseMcpTags({ "a/x": 0.1, "a/y": 1 }, master),
        /Duplicate normalized tag category/,
    );
    assert.doesNotThrow(() => assertUniqueMcpTagCategories(mcpMaster));
});
