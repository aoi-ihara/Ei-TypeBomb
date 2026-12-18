import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForExitFlush } from "../../lib/playground/exit-flush";

test("exit waits for a successful flush and invokes it exactly once", async () => {
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    let exited = false;
    const exit = waitForExitFlush(() => {
        calls++;
        return pending;
    }, 1000).then(() => {
        exited = true;
    });
    await Promise.resolve();
    assert.equal(calls, 1);
    assert.equal(exited, false);
    release();
    await exit;
    assert.equal(exited, true);
});

test("a stalled flush does not prevent leaving or cancel the original send", async () => {
    let release!: () => void;
    let completed = false;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    }).then(() => {
        completed = true;
    });
    await waitForExitFlush(() => pending, 5);
    assert.equal(completed, false);
    release();
    await pending;
    assert.equal(completed, true);
});

test("a flush rejection does not block exit", async () => {
    await waitForExitFlush(async () => {
        throw new Error("offline");
    }, 1000);
});
