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
    const summary = buildRoomMastery(room, items, stored, now);
    const ids = items.map(item => item.id);
    const byItem = { [items[0].id]: memory };
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, byItem, "input"),
        progress: getMasteryGraph(ids, byItem, now, "input").totals,
    });
    assert.equal(summary?.progress.masteredNow, 1);
    assert.equal(buildRoomMastery(room, items, stored, now + 86_400_000)?.progress.masteredNow, 0);
});

test("no current memory produces no bar; removed items are ignored", () => {
    assert.equal(buildRoomMastery(room, items, new Map(), now), null);
    assert.equal(buildRoomMastery(room, items.slice(1), new Map([[memoryStorageId(room, items[0].id), memory]]), now), null);
});

const track = (stability: number, lastReviewedAt: string | null = new Date(now).toISOString()) => ({
    attempts: 1, correct: 1, correctStreak: 1, lastAttemptAt: new Date(now).toISOString(),
    stability, lastReviewedAt,
});
const emptyTrack = { attempts: 0, correct: 0, correctStreak: 0, lastAttemptAt: null };
const recognition = (item: Item, stability: number) => ({
    ...createInitialMemory(user, room, item.id),
    answerModeStats: { recognition: track(stability), recall: emptyTrack },
});

test("recognition-only practice appears on the list even for typable items", () => {
    const mem = recognition(items[0], 8);
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    const summary = buildRoomMastery(room, items, stored, now);
    const ids = items.map(i => i.id);
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, { [items[0].id]: mem }, "selection"),
        progress: getMasteryGraph(ids, { [items[0].id]: mem }, now, "selection").totals,
    });
    assert.equal(summary?.progress.masteredAfter24Hours, 1);
});

test("choose the stronger track independently for each item and count each once", () => {
    const first = { ...memory, stability: 8, answerModeStats: { recognition: track(1), recall: emptyTrack } };
    const second = { ...memory, itemId: items[1].id, stability: 1,
        answerModeStats: { recognition: track(8), recall: emptyTrack } };
    const stored = new Map(items.map((item, i) => [memoryStorageId(room, item.id), i ? second : first]));
    const byItem = { [items[0].id]: first, [items[1].id]: second };
    const modes = { [items[0].id]: "input", [items[1].id]: "selection" } as const;
    const ids = items.map(item => item.id);
    const summary = buildRoomMastery(room, items, stored, now);
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, byItem, "input", modes),
        progress: getMasteryGraph(ids, byItem, now, "input", modes).totals,
    });
    assert.deepEqual(summary?.progress, { total: 2, masteredNow: 2, masteredAfter3Hours: 2, masteredAfter24Hours: 2 });
});

test("an unreviewed recognition track cannot replace actual recall evidence", () => {
    const mem = { ...memory, answerModeStats: { recognition: track(180, null), recall: emptyTrack } };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    const ids = items.map(i => i.id);
    assert.deepEqual(buildRoomMastery(room, items, stored, now), {
        gradient: stabilityGradient(ids, { [items[0].id]: mem }, "input"),
        progress: getMasteryGraph(ids, { [items[0].id]: mem }, now, "input").totals,
    });
});

test("equal stability prefers recall and uses its review anchor for the forecast", () => {
    const mem = { ...memory, answerModeStats: { recognition: track(1, new Date(now - 86_400_000).toISOString()), recall: emptyTrack } };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    assert.equal(buildRoomMastery(room, items, stored, now)?.progress.masteredNow, 1);
});

test("legacy recognition history with a clean streak remains visible", () => {
    const mem = { ...createInitialMemory(user, room, items[0].id),
        answerModeStats: { recognition: { attempts: 1, correct: 1, correctStreak: 1,
            lastAttemptAt: new Date(now).toISOString() }, recall: emptyTrack } };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    assert.equal(buildRoomMastery(room, items, stored, now)?.progress.masteredNow, 1);
});
