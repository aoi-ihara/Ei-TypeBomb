import assert from "node:assert/strict";
import test from "node:test";
import {
    sendHeartbeat,
    startPrimaryHeartbeat,
} from "../src/lib/betterStackHeartbeat";

const endpoint =
    "https://incidents.betterstack.com/api/v1/heartbeat/test-token";

test("only configured primary starts a heartbeat, immediately", () => {
    const urls: string[] = [];
    const fetcher = (async (url: URL) => {
        urls.push(url.href);
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    for (const role of ["replica", "standalone"] as const) {
        startPrimaryHeartbeat(role, endpoint, fetcher)();
    }
    startPrimaryHeartbeat("primary", undefined, fetcher)();
    assert.deepEqual(urls, []);
    const stop = startPrimaryHeartbeat("primary", endpoint, fetcher);
    assert.deepEqual(urls, [endpoint]);
    stop();
});

test("invalid endpoint is disabled without exposing its value", () => {
    const messages: string[] = [];
    const fetcher = (() => {
        assert.fail("invalid heartbeat URL must not be requested");
    }) as typeof fetch;
    for (const value of [
        "https://example.test/api/v1/heartbeat/test-token",
        endpoint + "/fail",
        endpoint + "?secret=another",
        endpoint.replace("https:", "http:"),
    ]) {
        startPrimaryHeartbeat("primary", value, fetcher, (m) =>
            messages.push(m),
        )();
    }
    assert.equal(messages.length, 4);
    assert.ok(messages.every((message) => !message.includes("test-token")));
});

test("heartbeat uses GET, rejects redirects, and accepts only successful status", async () => {
    const controller = new AbortController();
    for (const status of [200, 204, 302, 500]) {
        const fetcher = (async (_url: URL, options: RequestInit) => {
            assert.equal(options.method, "GET");
            assert.equal(options.redirect, "error");
            assert.equal(options.signal, controller.signal);
            return new Response(null, { status });
        }) as typeof fetch;
        assert.equal(
            await sendHeartbeat(new URL(endpoint), controller.signal, fetcher),
            status < 300,
        );
    }
    const rejected = (async () => {
        throw new Error("network error");
    }) as typeof fetch;
    assert.equal(
        await sendHeartbeat(new URL(endpoint), controller.signal, rejected),
        false,
    );
});

test("stopping the heartbeat aborts an active request", () => {
    let signal: AbortSignal | null | undefined;
    const fetcher = (async (_url: URL, options: RequestInit) => {
        signal = options.signal;
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    const stop = startPrimaryHeartbeat("primary", endpoint, fetcher);
    assert.equal(signal?.aborted, false);
    stop();
    assert.equal(signal?.aborted, true);
});
