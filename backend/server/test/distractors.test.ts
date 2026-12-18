import assert from "node:assert/strict";
import test from "node:test";
import {
    buildDistractorConfig,
    DEFAULT_SIMILARITY_STRENGTH,
    DISTRACTOR_PAGE_SIZE,
    loadRoomDistractorConfig,
    sampleWeightedDistractors,
    similarityStrengthFromFlagResponse,
    similarityStrengthFromPayload,
    type DistractorTagRow,
} from "../../shared/distractors";
import {
    createChoiceOptions,
    onlineChoiceOptions,
} from "../../shared/study-formats";
import type { Item } from "../../shared/types";

const items: Item[] = [
    "correct",
    "close",
    "partial",
    "far",
    "untagged",
    "other",
    "close",
].map((answer, index) => ({
    id: String(index),
    type: "typed_recall",
    prompt: "question " + index,
    answer,
}));
const rows: DistractorTagRow[] = items.map((item, index) => ({
    id: "database-" + index,
    source_item_id: item.id,
    question: item.prompt,
    answer: item.answer,
    tags_version: 1,
    edit_version: 1,
    tags_master_signature: "current",
    tags_json: [
        { topic: { x: 99 } },
        { topic: { x: 99 } },
        { topic: { x: 57 } },
        { topic: { y: 99 } },
        null,
        { topic: { x: 36 } },
        { topic: { y: 99 } },
    ][index],
}));

test("a room load never combines tag scores from different master generations", async () => {
    const firstPage = Array.from(
        { length: DISTRACTOR_PAGE_SIZE },
        (_, index) => rows[index % rows.length],
    );
    const readConfig = (signature: string) =>
        loadRoomDistractorConfig(
            "room",
            items,
            async (offset) =>
                offset === 0
                    ? firstPage
                    : [{ ...rows[1], tags_master_signature: signature }],
            {},
        );
    assert.ok(await readConfig("current"));
    assert.equal(await readConfig("new-master"), undefined);
});

test("zero strength preserves the original random choices, including order", () => {
    const config = buildDistractorConfig(items, rows, 0);
    assert.equal(config?.similarityStrength, 0);
    // Option order captured from the PR #93 implementation without tags.
    assert.deepEqual(
        onlineChoiceOptions(items[0], items, "game", "bomb", 0, config),
        ["partial", "correct", "close", "untagged"],
    );
    for (let turn = 0; turn < 100; turn++) {
        assert.deepEqual(
            onlineChoiceOptions(items[0], items, "game", "bomb", turn, config),
            onlineChoiceOptions(items[0], items, "game", "bomb", turn),
        );
    }
});

test("more similar answers appear more often and untagged answers remain eligible", () => {
    const trials = 3000;
    function omissions(strength: number) {
        // Use independent, reproducible game seeds for the distinct draws.
        const config = buildDistractorConfig(items, rows, strength);
        const counts = { close: 0, partial: 0, untagged: 0 };
        for (let seed = 0; seed < trials; seed++) {
            const options = onlineChoiceOptions(
                items[0],
                items,
                "game-" + seed,
                "bomb",
                0,
                config,
            );
            for (const answer of Object.keys(
                counts,
            ) as (keyof typeof counts)[]) {
                if (!options.includes(answer)) counts[answer]++;
            }
        }
        return counts;
    }
    const uniform = omissions(0);
    const weighted = omissions(5);
    assert.ok(weighted.close < uniform.close / 4);
    assert.ok(weighted.close < weighted.partial);
    assert.ok(weighted.partial < weighted.untagged);
    assert.ok(weighted.untagged < trials);
});

test("duplicate categories do not change the scale of the log-overlap", () => {
    const doubled = rows.map((row) => {
        const tags = row.tags_json as { topic: Record<string, number> } | null;
        return {
            ...row,
            tags_json: tags ? { ...tags, duplicate: tags.topic } : null,
        };
    });
    const singleConfig = buildDistractorConfig(items, rows);
    const doubledConfig = buildDistractorConfig(items, doubled);
    for (let turn = 0; turn < 100; turn++) {
        assert.deepEqual(
            onlineChoiceOptions(
                items[0],
                items,
                "game",
                "bomb",
                turn,
                doubledConfig,
            ),
            onlineChoiceOptions(
                items[0],
                items,
                "game",
                "bomb",
                turn,
                singleConfig,
            ),
        );
    }
});

test("uses each distinct same-room answer once and handles a limited answer pool", () => {
    const config = buildDistractorConfig(items, rows);
    const subset = [
        items[0],
        items[1],
        items[4],
        items[6],
        { ...items[2], answer: " " },
        { ...items[3], answer: items[0].answer },
    ];
    assert.deepEqual(
        new Set(createChoiceOptions(items[0], subset, () => 0, 4, config)),
        new Set(["correct", "close", "untagged"]),
    );
    assert.deepEqual(
        createChoiceOptions(items[0], [items[0]], () => 0, 4, config),
        ["correct"],
    );
    const options = createChoiceOptions(items[0], items, () => 1, 10, config);
    assert.equal(options.length, 4);
    assert.equal(new Set(options).size, 4);
});

test("missing, stale or inactive question/candidate tags preserve the original seeded choices", () => {
    const configs = [
        rows.slice(1),
        rows.slice(0, 1),
        rows.map((row) => ({ ...row, tags_version: 0 })),
        rows.map((row) => ({ ...row, tags_json: { topic: { x: 15 } } })),
    ].map((tags) => buildDistractorConfig(items, tags));
    for (const config of configs) {
        for (let turn = 0; turn < 100; turn++) {
            assert.deepEqual(
                onlineChoiceOptions(
                    items[0],
                    items,
                    "game",
                    "bomb",
                    turn,
                    config,
                ),
                onlineChoiceOptions(items[0], items, "game", "bomb", turn),
            );
        }
    }
});

test("online selection is reproducible from the seed and serialized snapshot", () => {
    const config = buildDistractorConfig(items, rows);
    const restored = JSON.parse(JSON.stringify(config));
    const allChoices = new Set<string>();
    for (let turn = 0; turn < 100; turn++) {
        const choices = onlineChoiceOptions(
            items[0],
            items,
            "game",
            "bomb",
            turn,
            config,
        );
        assert.deepEqual(
            onlineChoiceOptions(
                items[0],
                items,
                "game",
                "bomb",
                turn,
                restored,
            ),
            choices,
        );
        allChoices.add(JSON.stringify(choices));
    }
    assert.ok(allChoices.size > 4);
});

test("validates strengths and treats a threshold-only payload or snapshot as the default", () => {
    const fallback = DEFAULT_SIMILARITY_STRENGTH;
    for (const similarityStrength of [
        -1,
        NaN,
        Infinity,
        -Infinity,
        "5",
        null,
        undefined,
    ]) {
        assert.equal(
            similarityStrengthFromPayload({ similarityStrength }),
            fallback,
        );
    }
    for (const invalid of [null, [], "{", { minimumScore: -12 }]) {
        assert.equal(similarityStrengthFromPayload(invalid), fallback);
    }
    assert.equal(
        similarityStrengthFromPayload(
            '{"minimumScore":-12,"similarityStrength":0}',
        ),
        0,
    );
    assert.equal(
        similarityStrengthFromPayload({ similarityStrength: Number.MAX_VALUE }),
        Number.MAX_VALUE,
    );

    const config = buildDistractorConfig(items, rows)!;
    const oldSnapshot = {
        categories: config.categories,
        scoresByItemId: config.scoresByItemId,
        minimumScore: -12,
    };
    assert.deepEqual(
        onlineChoiceOptions(items[0], items, "game", "bomb", 7, oldSnapshot),
        onlineChoiceOptions(items[0], items, "game", "bomb", 7, config),
    );
});

test("supports both flag response shapes and defaults on disabled or invalid flags", () => {
    const key = "etb-distractor-selection";
    const enabled = {
        flags: {
            [key]: {
                enabled: true,
                metadata: { payload: '{"similarityStrength":0}' },
            },
        },
    };
    const legacy = {
        featureFlags: { [key]: "control" },
        featureFlagPayloads: { [key]: '{"similarityStrength":2.5}' },
    };
    assert.equal(similarityStrengthFromFlagResponse(enabled), 0);
    assert.equal(similarityStrengthFromFlagResponse(legacy), 2.5);
    for (const response of [
        null,
        {},
        { ...enabled, errorsWhileComputingFlags: true },
        { ...legacy, flags: { [key]: { enabled: false } } },
        { ...legacy, featureFlags: { [key]: false } },
        { ...legacy, featureFlags: { [key]: null } },
        {
            flags: {
                [key]: {
                    enabled: true,
                    metadata: { payload: '{"similarityStrength":-5}' },
                },
            },
        },
    ]) {
        assert.equal(
            similarityStrengthFromFlagResponse(response),
            DEFAULT_SIMILARITY_STRENGTH,
        );
    }
});

test("equal similarities still use noise at the largest finite strength", () => {
    const sameTags = rows.map((row) => ({
        ...row,
        tags_json: { topic: { x: 99 } },
    }));
    const config = buildDistractorConfig(items, sameTags, Number.MAX_VALUE);
    const uniformDraws = [0, 1, 0, 0, 0];
    assert.deepEqual(
        sampleWeightedDistractors(
            items[0],
            items,
            1,
            () => uniformDraws.shift()!,
            config,
        ),
        ["partial"],
    );
});

test("zero-overlap and untagged answers tie even at the largest finite strength", () => {
    const candidates = [items[0], items[3], items[4]];
    const config = buildDistractorConfig(
        candidates,
        [rows[0], rows[3], rows[4]],
        Number.MAX_VALUE,
    );
    const uniformDraws = [0, 1];
    assert.deepEqual(
        sampleWeightedDistractors(
            items[0],
            candidates,
            1,
            () => uniformDraws.shift()!,
            config,
        ),
        ["untagged"],
    );
});

test("older clients and rollback servers retain the same correct option index", () => {
    const config = buildDistractorConfig(items, rows);
    for (let turn = 0; turn < 100; turn++) {
        const legacy = onlineChoiceOptions(
            items[0],
            items,
            "game",
            "bomb",
            turn,
        );
        const updated = onlineChoiceOptions(
            items[0],
            items,
            "game",
            "bomb",
            turn,
            config,
        );
        assert.equal(updated.indexOf("correct"), legacy.indexOf("correct"));
        assert.equal(updated.length, legacy.length);
        assert.equal(new Set(updated).size, updated.length);
    }
});

test("answer kind narrows both generators before tags, including rooms without tags", () => {
    const groups = [
        ["−３.５", "1,024", "4", "５％", ".25"],
        ["apple", "café", "banana", "New York", "ＡＢＣ"],
        ["泳ぐ", "たべる", "ゲーム", "食べ物", "ｶﾒﾗ"],
        ["한국", "사람", "학교", "水요일", "한글"],
        ["上海", "東京", "北京", "杭州", "京都"],
    ];
    const room = groups
        .flat()
        .map((answer, i) => ({ ...items[0], id: String(i), answer }));
    for (const group of groups) {
        const question = room.find((entry) => entry.answer === group[0])!;
        for (const options of [
            createChoiceOptions(question, room),
            onlineChoiceOptions(question, room, "g", "b", 1),
        ]) {
            assert.equal(new Set(options).size, 4);
            assert.ok(options.includes(question.answer));
            assert.ok(options.every((answer) => group.includes(answer)));
        }
    }
    const tags = room.map((entry) => ({
        ...rows[0],
        source_item_id: entry.id,
        answer: entry.answer,
        tags_json: {
            topic: {
                x: entry.id === "0" || Number(entry.id) >= 4 ? 99 : 0,
                y: entry.id === "4" ? 99 : 0,
            },
        },
    }));
    const config = buildDistractorConfig(room, tags, 1000);
    const options = createChoiceOptions(room[0], room, () => 0.5, 2, config);
    assert.deepEqual(
        new Set(options),
        new Set([room[0].answer, room[4].answer]),
    );
});

test("too few distinct matches fill only the remaining slots and preserve the online correct index", () => {
    const room = ["1", "2", "2", "apple", "空", "꽃"].map((answer, i) => ({
        ...items[0],
        id: String(i),
        answer,
    }));
    const latin = room.map((entry) => ({
        ...entry,
        answer: "answer" + entry.answer.codePointAt(0),
    }));
    for (let turn = 0; turn < 30; turn++) {
        const options = onlineChoiceOptions(room[0], room, "g", "b", turn);
        assert.equal(new Set(options).size, 4);
        assert.ok(options.includes("2"));
        assert.equal(
            options.indexOf("1"),
            onlineChoiceOptions(latin[0], latin, "g", "b", turn).indexOf(
                latin[0].answer,
            ),
        );
    }
});


test("distractor lookup reports an unexpected read failure but not missing tags", async () => {
    const errors: unknown[] = [];
    const onFailure = (error: unknown) => { errors.push(error); };
    const items: Item[] = [
        { id: "a", type: "typed_recall", prompt: "A", answer: "a" },
        { id: "b", type: "typed_recall", prompt: "B", answer: "b" },
    ];
    const env = {};
    const failure = new Error("database unavailable");
    assert.equal(await loadRoomDistractorConfig("room", items, async () => { throw failure; }, env, onFailure), undefined);
    assert.deepEqual(errors, [failure]);
    assert.equal(await loadRoomDistractorConfig("room", items, async () => [], env, onFailure), undefined);
    assert.deepEqual(errors, [failure]);
});
