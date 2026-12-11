import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDashboard, type DashboardSnapshot } from "../src/lib/console/renderer";

const snapshot: DashboardSnapshot = {
    role: "primary", draining: false, connections: 4, playing: 2,
    waiting: 1, spectators: 1, other: 0, peers: [
        { role: "Primary", url: "https://primary.example.com", local: true, connected: false },
        { role: "Secondary", url: "https://worker.example.com/ws", local: false, connected: true, lastContactAt: 9000, rttMs: 12 },
        { role: "Fallback", url: "https://render.example.com", local: false, connected: false },
    ],
};
const frame = (changes: Partial<Parameters<typeof renderDashboard>[0]> = {}) => renderDashboard({
    width: 100, height: 60, now: 10000, uptime: 100, port: 3001, rooms: [],
    events: [], latencySamples: [], roomIssues: new Map(), snapshot, color: false, ...changes,
});
test("distinguishes connection counts, RPC and replication observations", () => {
    const output = frame();
    assert.match(output, /Connections 4/);
    assert.match(output, /Playing 2.*Waiting 1.*Spectating 1/);
    assert.match(output, /Secondary  Connected  12 ms/);
    assert.match(output, /worker.example.com\/ws/);
    assert.match(output, /Last replication: Not observed/);
    assert.match(output, /Fallback  Not connected/);
    assert.doesNotMatch(output, /Synced|Operational/);
});
test("stale peer RPC and failed replication are not green", () => {
    const peers = snapshot.peers.map((p, i) => i === 1 ? { ...p,
        lastContactAt: 1000, lastReplication: { at: 9000, ok: false },
    } : p);
    const output = frame({ snapshot: { ...snapshot, peers } });
    assert.match(output, /Awaiting RPC/);
    assert.match(output, /Last replication: Failed/);
});
test("viewport is bounded and terminal controls in activity are sanitized", () => {
    const events = [{ context: "ROOM", message: "hello\x1b[2J\nworld", at: 10000 }];
    const output = frame({ events });
    assert.doesNotMatch(output, /\x1b/);
    assert.match(output, /hello \[2J world/);
    const small = frame({ width: 20, height: 8, events });
    assert.ok(small.split("\n").length <= 7);
    assert.ok(small.split("\n").every((line) => line.length <= 19));
});

test("recent error stays visible even when activity panel is truncated", () => {
    const events = [{ context: "ERROR", message: "Route failed", at: 10000 }];
    const output = frame({ width: 60, height: 8, events });
    assert.match(output.split("\n")[0], /Recent error/);
    assert.doesNotMatch(output, /RECENT ACTIVITY/);
    assert.match(frame({ width: 60, height: 2, events }), /Recent error/);
    assert.doesNotMatch(frame(), /Recent error/);
});
