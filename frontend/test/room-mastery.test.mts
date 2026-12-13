import assert from "node:assert/strict";
import test from "node:test";
import { buildRoomMasteryFromIds } from "../lib/playground/room-mastery";
import { memoryStorageId } from "../lib/playground/memory-storage-id";
import { createInitialMemory } from "../lib/playground/memory";
import { stabilityGradient } from "../lib/playground/stability-gradient";
import { getMasteryGraph } from "../lib/playground/mastery-graph";
import type { Item } from "../type";
import {
    GUEST_MEMORY_USER_ID,
    loadGuestMemory,
} from "../lib/playground/guest-memory";
import { summarizeRoomMastery } from "../lib/playground/mastery-summary";

const room = "4c129b25-e177-4ecf-a44d-5c431d44f024";
const user = "8fa9dc73-1d15-4241-afdf-aed32e624f64";
const items: Item[] = [
    { id: "legacy-1", type: "typed_recall", prompt: "猫", answer: "cat" },
    { id: "legacy-2", type: "typed_recall", prompt: "犬", answer: "dog" },
];
const itemIds = items.map((item) => item.id);
const now = Date.parse("2026-12-11T00:00:00Z");
const memory = {
    ...createInitialMemory(user, room, items[0].id),
    reviewCount: 1,
    lastReviewedAt: new Date(now).toISOString(),
    stability: 1,
};

test("list uses the same graph as input play, including unlearned items and legacy storage aliases", () => {
    const stored = new Map([[memoryStorageId(room, items[0].id), memory]]);
    const summary = buildRoomMasteryFromIds(room, itemIds, stored, now);
    const ids = items.map((item) => item.id);
    const byItem = { [items[0].id]: memory };
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, byItem, "input"),
        progress: getMasteryGraph(ids, byItem, now, "input").totals,
    });
    assert.equal(summary?.progress.masteredNow, 1);
    assert.equal(
        buildRoomMasteryFromIds(room, itemIds, stored, now + 86_400_000)
            ?.progress.masteredNow,
        0,
    );
});

test("no current memory produces no bar; removed items are ignored", () => {
    assert.equal(buildRoomMasteryFromIds(room, itemIds, new Map(), now), null);
    assert.equal(
        buildRoomMasteryFromIds(
            room,
            itemIds.slice(1),
            new Map([[memoryStorageId(room, items[0].id), memory]]),
            now,
        ),
        null,
    );
});

const track = (
    stability: number,
    lastReviewedAt: string | null = new Date(now).toISOString(),
) => ({
    attempts: 1,
    correct: 1,
    correctStreak: 1,
    lastAttemptAt: new Date(now).toISOString(),
    stability,
    lastReviewedAt,
});
const emptyTrack = {
    attempts: 0,
    correct: 0,
    correctStreak: 0,
    lastAttemptAt: null,
};
const recognition = (item: Item, stability: number) => ({
    ...createInitialMemory(user, room, item.id),
    answerModeStats: { recognition: track(stability), recall: emptyTrack },
});

test("recognition-only practice appears on the list even for typable items", () => {
    const mem = recognition(items[0], 8);
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    const summary = buildRoomMasteryFromIds(room, itemIds, stored, now);
    const ids = items.map((i) => i.id);
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, { [items[0].id]: mem }, "selection"),
        progress: getMasteryGraph(ids, { [items[0].id]: mem }, now, "selection")
            .totals,
    });
    assert.equal(summary?.progress.masteredAfter24Hours, 1);
});

test("choose the stronger track independently for each item and count each once", () => {
    const first = {
        ...memory,
        stability: 8,
        answerModeStats: { recognition: track(1), recall: emptyTrack },
    };
    const second = {
        ...memory,
        itemId: items[1].id,
        stability: 1,
        answerModeStats: { recognition: track(8), recall: emptyTrack },
    };
    const stored = new Map(
        items.map((item, i) => [
            memoryStorageId(room, item.id),
            i ? second : first,
        ]),
    );
    const byItem = { [items[0].id]: first, [items[1].id]: second };
    const modes = {
        [items[0].id]: "input",
        [items[1].id]: "selection",
    } as const;
    const ids = items.map((item) => item.id);
    const summary = buildRoomMasteryFromIds(room, itemIds, stored, now);
    assert.deepEqual(summary, {
        gradient: stabilityGradient(ids, byItem, "input", modes),
        progress: getMasteryGraph(ids, byItem, now, "input", modes).totals,
    });
    assert.deepEqual(summary?.progress, {
        total: 2,
        masteredNow: 2,
        masteredAfter3Hours: 2,
        masteredAfter24Hours: 2,
    });
});

test("an unreviewed recognition track cannot replace actual recall evidence", () => {
    const mem = {
        ...memory,
        answerModeStats: { recognition: track(180, null), recall: emptyTrack },
    };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    const ids = items.map((i) => i.id);
    assert.deepEqual(buildRoomMasteryFromIds(room, itemIds, stored, now), {
        gradient: stabilityGradient(ids, { [items[0].id]: mem }, "input"),
        progress: getMasteryGraph(ids, { [items[0].id]: mem }, now, "input")
            .totals,
    });
});

test("equal stability prefers recall and uses its review anchor for the forecast", () => {
    const mem = {
        ...memory,
        answerModeStats: {
            recognition: track(1, new Date(now - 86_400_000).toISOString()),
            recall: emptyTrack,
        },
    };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    assert.equal(
        buildRoomMasteryFromIds(room, itemIds, stored, now)?.progress
            .masteredNow,
        1,
    );
});

test("legacy recognition history with a clean streak remains visible", () => {
    const mem = {
        ...createInitialMemory(user, room, items[0].id),
        answerModeStats: {
            recognition: {
                attempts: 1,
                correct: 1,
                correctStreak: 1,
                lastAttemptAt: new Date(now).toISOString(),
            },
            recall: emptyTrack,
        },
    };
    const stored = new Map([[memoryStorageId(room, items[0].id), mem]]);
    assert.equal(
        buildRoomMasteryFromIds(room, itemIds, stored, now)?.progress
            .masteredNow,
        1,
    );
});

test("guest history uses original item IDs, rejects account memory and excludes removed items", () => {
    const guest = { ...memory, userId: GUEST_MEMORY_USER_ID };
    const storage = {
        getItem: (key: string) => {
            assert.equal(key, "playground-memory:guest:" + room);
            return JSON.stringify({
                [items[0].id]: guest,
                [items[1].id]: { ...memory, itemId: items[1].id },
                removed: { ...guest, itemId: "removed" },
            });
        },
    };
    const stored = loadGuestMemory(room, undefined, storage);
    assert.deepEqual(Object.keys(stored), [items[0].id, "removed"]);
    const summary = summarizeRoomMastery(
        items.map((item) => item.id),
        stored,
        now,
    );
    assert.deepEqual(
        summary,
        buildRoomMasteryFromIds(
            room,
            itemIds,
            new Map([[memoryStorageId(room, items[0].id), memory]]),
            now,
        ),
    );
    assert.equal(summary?.progress.total, 2);
    assert.equal(summary?.progress.masteredNow, 1);
    assert.equal(summarizeRoomMastery([items[1].id], stored, now), null);
});

test("guest storage failures leave the optional bar hidden", () => {
    assert.deepEqual(
        loadGuestMemory(room, undefined, { getItem: () => "invalid JSON" }),
        {},
    );
    assert.deepEqual(
        loadGuestMemory(room, undefined, {
            getItem: () => {
                throw new Error("blocked");
            },
        }),
        {},
    );
});

test("recall and recognition bars use independent evidence", () => {
    const recallOnly = { [items[0].id]: memory };
    const recognitionOnly = { [items[0].id]: recognition(items[0], 8) };
    const empty = stabilityGradient(itemIds, {}, "input");
    assert.notEqual(stabilityGradient(itemIds, recallOnly, "input"), empty);
    assert.equal(stabilityGradient(itemIds, recallOnly, "selection"), empty);
    assert.equal(stabilityGradient(itemIds, recognitionOnly, "input"), empty);
    assert.notEqual(
        stabilityGradient(itemIds, recognitionOnly, "selection"),
        empty,
    );
    assert.equal(
        getMasteryGraph(itemIds, recognitionOnly, now, "input").totals
            .masteredNow,
        0,
    );
    assert.equal(
        getMasteryGraph(itemIds, recallOnly, now, "selection").totals
            .masteredNow,
        0,
    );
});
