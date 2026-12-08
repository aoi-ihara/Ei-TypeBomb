import assert from "node:assert/strict";
import test from "node:test";
import { buildDistractorConfig, DEFAULT_MINIMUM_MATCH_SCORE, getSimilarAnswers, minimumMatchScore, thresholdFromFlagResponse, type DistractorTagRow } from "../../shared/distractors";
import { createChoiceOptions, onlineChoiceOptions } from "../../shared/study-formats";
import { matchScore } from "../../shared/tag-similarity";
import type { Item } from "../../shared/types";

const items: Item[] = ["correct", "close1", "close2", "close3", "far", "untagged", "close1"].map((answer, index) => ({
    id: String(index), type: "typed_recall", prompt: "question " + index, answer,
}));
const rows: DistractorTagRow[] = items.map((item, index) => ({
    id: "database-" + index, source_item_id: item.id, question: item.prompt, answer: item.answer,
    tags_version: 1, edit_version: 1,
    tags_json: index === 5 ? null : { topic: { x: index === 4 ? 0 : 99, y: index === 4 ? 99 : 0 } },
}));

test("threshold uses the same directional log-overlap as room search", () => {
    const score = matchScore({ topic: { x: 99, y: 0 } }, { topic: { x: 99, y: 0 } });
    const config = buildDistractorConfig(items, rows, score);
    assert.deepEqual([...getSimilarAnswers(items[0], items, config)], ["close1", "close2", "close3"]);
    assert.deepEqual([...getSimilarAnswers(items[0], items, buildDistractorConfig(items, rows, score + 0.001))], []);
    const options = createChoiceOptions(items[0], items, () => 0.5, 4, config);
    assert.deepEqual(new Set(options), new Set(["correct", "close1", "close2", "close3"]));
});

test("fills fewer than three matches from distinct remaining same-room answers", () => {
    const config = buildDistractorConfig(items, rows.filter((_, i) => i === 0 || i === 1), -1);
    const options = createChoiceOptions(items[0], items, () => 0, 4, config);
    assert.equal(options.length, 4);
    assert.equal(new Set(options).size, 4);
    assert.ok(options.includes("correct") && options.includes("close1"));
    assert.equal(createChoiceOptions(items[0], items.slice(0, 2), () => 0, 4, config).length, 2);
});

test("missing, stale or inactive tags preserve the original seeded random choices", () => {
    for (const modified of [rows.slice(1), rows.map(row => ({ ...row, tags_version: 0 })), rows.map(row => ({ ...row, tags_json: { topic: { x: 15 } } }))]) {
        const config = buildDistractorConfig(items, modified);
        assert.deepEqual(onlineChoiceOptions(items[0], items, "game", "bomb", 1, config),
            onlineChoiceOptions(items[0], items, "game", "bomb", 1));
    }
});

test("online selection is reproducible after serializing the room config", () => {
    const config = buildDistractorConfig(items, rows, -1);
    assert.deepEqual(onlineChoiceOptions(items[0], items, "game", "bomb", 7, config),
        onlineChoiceOptions(items[0], items, "game", "bomb", 7, JSON.parse(JSON.stringify(config))));
});

test("flag payload supports raw score and legacy loss budget; malformed data falls back", () => {
    assert.equal(minimumMatchScore({ minimumScore: -2 }), -2);
    assert.equal(minimumMatchScore('{"similarityStrength":3}'), -3);
    assert.equal(minimumMatchScore({ minimumScore: "3" }), DEFAULT_MINIMUM_MATCH_SCORE);
    const key = "etb-distractor-selection";
    assert.equal(thresholdFromFlagResponse({ flags: { [key]: { enabled: true, metadata: { payload: '{"minimumScore":-3}' } } } }), -3);
    assert.equal(thresholdFromFlagResponse({ flags: { [key]: { enabled: false } } }), DEFAULT_MINIMUM_MATCH_SCORE);
    assert.equal(thresholdFromFlagResponse({ featureFlags: { [key]: "control" }, featureFlagPayloads: { [key]: '{"minimumScore":-4}' } }), -4);
});

test("older clients and rollback servers retain the same correct option index", () => {
    const config = buildDistractorConfig(items, rows, -1);
    for (let turn = 0; turn < 100; turn++) {
        const legacy = onlineChoiceOptions(items[0], items, "game", "bomb", turn);
        const updated = onlineChoiceOptions(items[0], items, "game", "bomb", turn, config);
        assert.equal(updated.indexOf("correct"), legacy.indexOf("correct"));
        assert.equal(updated.length, legacy.length);
        assert.equal(new Set(updated).size, updated.length);
    }
});
