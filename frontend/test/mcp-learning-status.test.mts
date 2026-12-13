import assert from "node:assert/strict";
import test from "node:test";
import { summarizeMcpLearningStatus } from "../lib/mcp/learning-status";
import { buildRoomMastery } from "../lib/playground/room-mastery";
import { createInitialMemory } from "../lib/playground/memory";
import { memoryStorageId } from "../lib/playground/memory-storage-id";
import type { Item } from "../type";

const room = "4c129b25-e177-4ecf-a44d-5c431d44f024";
const user = "8fa9dc73-1d15-4241-afdf-aed32e624f64";
const items: Item[] = [
    { id: "legacy-1", type: "typed_recall", prompt: "猫", answer: "cat" },
    { id: "legacy-2", type: "typed_recall", prompt: "犬", answer: "dog" },
];
const now = Date.parse("2026-12-11T00:00:00Z");
const memory = {
    ...createInitialMemory(user, room, items[0].id),
    reviewCount: 1,
    lastReviewedAt: new Date(now).toISOString(),
    stability: 8,
};

test("matches the room bar and includes unlearned items in the mean", () => {
    const stored = new Map([[memoryStorageId(room, items[0].id), memory]]);
    const status = summarizeMcpLearningStatus(room, items, stored, now);
    const progress = buildRoomMastery(room, items, stored, now)!.progress;
    assert.equal(status.total_items, 2);
    assert.equal(status.learned_items, 1);
    assert.equal(status.unlearned_items, 1);
    assert.equal(status.average_retention, 0.5);
    assert.equal(
        status.distribution.after_24_hours,
        progress.masteredAfter24Hours,
    );
    assert.equal(
        status.distribution.after_3_hours_only,
        progress.masteredAfter3Hours - progress.masteredAfter24Hours,
    );
    assert.equal(
        status.distribution.now_only,
        progress.masteredNow - progress.masteredAfter3Hours,
    );
    assert.equal(
        status.distribution.below_threshold_now,
        progress.total - progress.masteredNow,
    );
    assert.ok(
        summarizeMcpLearningStatus(room, items, stored, now + 86_400_000)
            .average_retention! < 0.5,
    );
});

test("empty, unlearned and deleted items are distinguished", () => {
    const stored = new Map([[memoryStorageId(room, items[0].id), memory]]);
    assert.equal(
        summarizeMcpLearningStatus(room, [], stored, now).average_retention,
        null,
    );
    const status = summarizeMcpLearningStatus(room, [items[1]], stored, now);
    assert.equal(status.average_retention, 0);
    assert.equal(status.learned_items, 0);
    assert.equal(status.distribution.below_threshold_now, 1);
});

test("recognition-only evidence counts using the same stronger track as the bar", () => {
    const recognition = {
        ...createInitialMemory(user, room, items[0].id),
        answerModeStats: {
            recognition: {
                attempts: 1,
                correct: 1,
                correctStreak: 1,
                lastAttemptAt: new Date(now).toISOString(),
                stability: 8,
                lastReviewedAt: new Date(now).toISOString(),
            },
            recall: {
                attempts: 0,
                correct: 0,
                correctStreak: 0,
                lastAttemptAt: null,
            },
        },
    };
    const status = summarizeMcpLearningStatus(
        room,
        items,
        new Map([[memoryStorageId(room, items[0].id), recognition]]),
        now,
    );
    assert.equal(status.learned_items, 1);
    assert.equal(status.average_retention, 0.5);
    assert.equal(status.distribution.after_24_hours, 1);
});
