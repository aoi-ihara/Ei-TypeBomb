/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
function load(file, globals = {}) {
    const scope = { exports: {}, ...globals };
    vm.runInNewContext(
        ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2020,
            },
        }).outputText,
        scope,
    );
    return scope.exports;
}

const memory = load("lib/playground/memory.ts");
const scheduler = load("lib/playground/scheduler.ts", {
    require: () => memory,
});

test("short retries precede spaced confirmation checks", () => {
    const ids = Array.from({ length: 20 }, (_, index) => String(index));
    const state = scheduler.createScheduler(ids, () => 0);
    const failed = {
        retryNeed: "short",
        reason: "failed_recall",
        independent: false,
    };
    const correct = { retryNeed: "none", independent: true };

    const first = scheduler.chooseNextUserItem(state);
    scheduler.recordUserAnswer(state, failed);
    assert.equal(state.retries[first.itemId].earliestTurn, first.turn + 3);

    const nextRetry = () => {
        for (let turn = 0; turn < ids.length; turn++) {
            const selected = scheduler.chooseNextUserItem(state);
            if (selected.reason === "retry") return selected;
            scheduler.recordUserAnswer(state, correct);
        }
        assert.fail("retry target never returned");
    };

    const firstRetry = nextRetry();
    assert.equal(firstRetry.itemId, first.itemId);
    scheduler.recordUserAnswer(state, failed);
    assert.equal(state.retries[first.itemId].earliestTurn, firstRetry.turn + 2);

    const secondRetry = nextRetry();
    assert.equal(secondRetry.itemId, first.itemId);
    scheduler.recordUserAnswer(state, correct);
    assert.equal(
        state.retries[first.itemId].earliestTurn,
        secondRetry.turn + 7,
    );
});

test("retry intervals remain feasible in rooms smaller than the configured gap", () => {
    const state = scheduler.createScheduler(["a", "b"], () => 0);
    const first = scheduler.chooseNextUserItem(state);
    scheduler.recordUserAnswer(state, {
        retryNeed: "short",
        reason: "failed_recall",
        independent: false,
    });
    assert.equal(state.retries[first.itemId].earliestTurn, state.turn + 2);
});
