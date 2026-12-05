import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
    createRoomTagRequest,
    parseRoomTagScores,
    roomTagInputSchema,
    roomTagContentSchema,
    roomTagMasterSchema,
    roomTagScoresSchema,
} from "../lib/room/room-tag-preview";

const roomId = "d78ec495-e2b6-4aa7-9539-0d3fb46a9e6b";
const input = roomTagContentSchema.parse({
    title: "コロイドの練習",
    explanation: "化学",
    items: [{ prompt: "分散質とは？", answer: "分散される物質", id: "discard" }],
});
const master = roomTagMasterSchema.parse([
    { category: "教科", tags: ["国語", "英語"] },
    { category: "分野", tags: ["コロイド"] },
]);
const prompt = "教材の学習目的と内容に基づき、各タグへの該当性を独立して判定する。";

test("client may submit only a valid room UUID", () => {
    assert.ok(roomTagInputSchema.safeParse({ roomId }).success);
    assert.equal(roomTagInputSchema.safeParse({ roomId: "bad" }).success, false);
    assert.equal(roomTagInputSchema.safeParse({ roomId, visibility: "public" }).success, false);
    assert.equal(roomTagInputSchema.safeParse({ roomId, title: "forged" }).success, false);
});

test("Jev receives the common prompt once and only permitted room content", () => {
    const { request, entries } = createRoomTagRequest(input, master, prompt);
    assert.equal(request.model, "jev-latest");
    assert.deepEqual(request.state, {
        instructions: prompt,
        title: "コロイドの練習",
        explanation: "化学",
        items: "分散質とは？/分散される物質",
    });
    assert.deepEqual(Object.keys(request.questions), ["q0", "q1", "q2"]);
    assert.ok(Object.values(request.questions).every(question => question.type === "noul"));
    assert.equal(request.questions.q2.instructions, "Does 分野/コロイド apply?");
    assert.equal(entries.length, 3);
});

test("items use compact pairs and escape literal delimiters and backslashes", () => {
    const content = {
        ...input,
        items: [
            { prompt: "猫", answer: "cat" },
            { prompt: "日本の憲法は？", answer: "日本国憲法" },
            { prompt: "1/2, x", answer: "a\\b/c,d" },
        ],
    };
    const { request } = createRoomTagRequest(content, master, prompt);
    assert.equal(request.state.items, "猫/cat,日本の憲法は？/日本国憲法,1\\/2\\, x/a\\\\b\\/c\\,d");
    assert.equal(createRoomTagRequest({ ...input, items: [] }, master, prompt).request.state.items, "");
    assert.equal(createRoomTagRequest({ ...input, items: [{ prompt: "", answer: "" }] }, master, prompt).request.state.items, "/");
    assert.equal(JSON.parse(JSON.stringify(request)).state.items, request.state.items);
});

test("up to 64 items are sent in their original order without sampling", (t) => {
    const random = t.mock.method(Math, "random", () => 0.5);
    for (const count of [0, 1, 63, 64]) {
        const items = Array.from({ length: count }, (_, i) => ({
            prompt: `p${i}`,
            answer: `a${i}`,
        }));
        const { request } = createRoomTagRequest({ ...input, items }, master, prompt);
        assert.equal(request.state.items, items.map(({ prompt, answer }) => `${prompt}/${answer}`).join(","));
    }
    assert.equal(random.mock.callCount(), 0);
});

test("more than 64 items are sampled without replacement or mutating the source", (t) => {
    const random = t.mock.method(Math, "random", () => 0.999999);
    for (const count of [65, 150, 512]) {
        const items = Array.from({ length: count }, (_, i) => ({
            prompt: `p${i}`,
            answer: `a${i}`,
        }));
        const original = items.map(({ prompt, answer }) => `${prompt}/${answer}`);
        const { request } = createRoomTagRequest({ ...input, items }, master, prompt);
        const sampled = request.state.items.split(",");
        assert.equal(sampled.length, 64);
        assert.equal(new Set(sampled).size, 64);
        assert.ok(sampled.every(item => original.includes(item)));
        assert.ok(sampled.includes(original[count - 1]));
        assert.deepEqual(items.map(({ prompt, answer }) => `${prompt}/${answer}`), original);
        assert.equal(Object.keys(request.questions).length, 3);
    }
    assert.equal(random.mock.callCount(), 64 * 3);
});

test("compact tag instructions escape delimiters without changing score keys", () => {
    const { request, entries } = createRoomTagRequest(input, [
        { category: "a/b", tags: ["c,d\\e"] },
    ], prompt);
    assert.equal(request.questions.q0.instructions, "Does a\\/b/c\\,d\\\\e apply?");
    assert.deepEqual(parseRoomTagScores({ answers: { q0: { noul: 1 } } }, entries), {
        "a/b": { "c,d\\e": 99 },
    });
});

test("100 tags form a single request and duplicate names in different categories remain distinct", () => {
    const largeMaster = Array.from({ length: 4 }, (_, category) => ({
        category: `分類${category}`,
        tags: Array.from({ length: 25 }, (_, tag) => `タグ${tag}`),
    }));
    const { request, entries } = createRoomTagRequest(input, largeMaster, prompt);
    assert.equal(entries.length, 100);
    assert.equal(Object.keys(request.questions).length, 100);
    const scores = parseRoomTagScores({
        answers: Object.fromEntries(entries.map(({ id }) => [id, { noul: 0.9 }])),
    }, entries);
    assert.equal(scores["分類0"]["タグ0"], 89);
    assert.equal(scores["分類3"]["タグ24"], 89);
    assert.equal(Object.keys(scores).length, 4);
});

test("probabilities become independent nested integer scores in the 0–99 range", () => {
    const { entries } = createRoomTagRequest(input, master, prompt);
    const scores = parseRoomTagScores({
        answers: {
            q0: { noul: 0 },
            q1: { noul: 0.5 },
            q2: { noul: 1 },
        },
    }, entries);
    assert.deepEqual(scores, { 教科: { 国語: 0, 英語: 50 }, 分野: { コロイド: 99 } });
    assert.ok(roomTagScoresSchema.safeParse(scores).success);
});

test("invalid, unexpected or missing probabilities never produce partial scores", () => {
    const { entries } = createRoomTagRequest(input, master, prompt);
    for (const value of [-0.01, 1.01, "0.5", null, NaN]) {
        assert.throws(() => parseRoomTagScores({
            answers: { q0: { noul: value }, q1: { noul: 0.5 }, q2: { noul: 1 } },
        }, entries));
    }
    assert.throws(() => parseRoomTagScores({ answers: { q0: { noul: 0 } } }, entries));
    assert.throws(() => parseRoomTagScores({
        answers: { q0: { noul: 0 }, q1: { noul: 0 }, unexpected: { noul: 1 } },
    }, entries));
    assert.throws(() => createRoomTagRequest(input, [], prompt));
    assert.throws(() => createRoomTagRequest(input, master, ""));
    assert.equal(roomTagScoresSchema.safeParse({ 教科: { 国語: 100 } }).success, false);
});

test("route checks database visibility before obtaining a managed prompt or calling Jev", () => {
    const route = readFileSync(new URL("../app/(api)/api/room-tag-preview/route.ts", import.meta.url), "utf8");
    const filter = route.indexOf('.eq("visibility", "public")');
    const guard = route.indexOf('if (!room || room.visibility !== "public")');
    const managedPrompt = route.indexOf("getTagCreationPrompt()");
    const jev = route.indexOf('fetch("https://api.typesafe.ai/v1/systemone"');
    assert.ok(filter >= 0 && guard > filter && managedPrompt > guard && jev > managedPrompt);
    assert.equal(route.split('fetch("https://api.typesafe.ai/v1/systemone"').length - 1, 1);
    assert.doesNotMatch(route, /\.(?:update|upsert|insert)\(/);
});

test("tag preview returns stage-specific failures and correlates safe server logs", () => {
    const route = readFileSync(new URL("../app/(api)/api/room-tag-preview/route.ts", import.meta.url), "utf8");
    for (const code of ["PROMPT_FETCH_FAILED", "TAG_MASTER_FETCH_FAILED", "JEV_REQUEST_FAILED", "JEV_RESPONSE_INVALID", "JEV_TIMEOUT"]) {
        assert.ok(route.includes(code), code);
    }
    assert.match(route, /Promise\.allSettled\(/);
    assert.match(route, /NextResponse\.json\(\{ error, code, requestId \}/);
    assert.match(route, /safeErrorDetails\(cause\)/);
    assert.match(route, /upstreamStatus/);
    assert.doesNotMatch(route, /console\.(?:warn|error|log)\([^\n]*(?:cause|apiKey|response\.text\()/);
    assert.match(route, /pendingUsers\.delete\(userId\)/);
});

test("tag preview UI displays the diagnostic code and ID", () => {
    const client = readFileSync(new URL("../components/rooms/detail/RoomTagPreview.tsx", import.meta.url), "utf8");
    assert.match(client, /data\?\.code/);
    assert.match(client, /data\?\.requestId/);
    assert.match(client, /診断ID:/);
    assert.match(client, /role="alert"/);
});
