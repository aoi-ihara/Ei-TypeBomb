import assert from "node:assert/strict";
import test from "node:test";
import { buildRoomMastery } from "../lib/playground/room-mastery";
import { memoryStorageId } from "../lib/playground/memory-storage-id";
import { createInitialMemory } from "../lib/playground/memory";
import { stabilityGradient } from "../lib/playground/stability-gradient";
import { getMasteryGraph } from "../lib/playground/mastery-graph";
import type { Item } from "../type";

const room = "4c129b25-e177-4ecf-a44d-5c431d44f024";
const user = "8fa9dc73-1d15-4241-afdf-aed32e624f64";
const items: Item[] = [
    { id: "legacy-1", type: "typed_recall", prompt: "猫", answer: "cat" },
    { id: "legacy-2", type: "typed_recall", prompt: "犬", answer: "dog" },
];
const now = Date.parse("2026-12-11T00:00:00Z");
const memory = { ...createInitialMemory(user, room, items[0].id), reviewCount: 1,
    lastReviewedAt: new Date(now).toISOString(), stability: 1 };

test("list uses the same graph as input play, including unlearned items and legacy storage aliases", () => {
    const stored = new Map([[memoryStorageId(room, items[0].id), memory]]);
    const summary = buildRoomMastery(room, items, [], stored, now);
    const ids = items.map(item => item.id);
    const byItem = { [items[0].id]: memory };
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, byItem, "input"),
        progress: getMasteryGraph(ids, byItem, now, "input").totals,
    });
    assert.equal(summary?.progress.masteredNow, 1);
    assert.equal(buildRoomMastery(room, items, [], stored, now + 86_400_000)?.progress.masteredNow, 0);
});

test("no current memory produces no bar; removed items are ignored", () => {
    assert.equal(buildRoomMastery(room, items, [], new Map(), now), null);
    assert.equal(buildRoomMastery(room, items.slice(1), [], new Map([[memoryStorageId(room, items[0].id), memory]]), now), null);
});

test("when input is disabled, the default recognition model is used", () => {
    const stored = new Map([[memoryStorageId(room, items[0].id), memory]]);
    const summary = buildRoomMastery(room, items, ["typing"], stored, now);
    assert.deepEqual(summary?.progress, getMasteryGraph(items.map(i => i.id), { [items[0].id]: memory }, now, "selection").totals);
    assert.equal(summary?.gradient, stabilityGradient(items.map(i => i.id), { [items[0].id]: memory }, "selection"));
});
