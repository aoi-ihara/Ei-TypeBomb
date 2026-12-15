import { test } from "node:test";
import assert from "node:assert/strict";
import {
    renderDashboard,
    type DashboardSnapshot,
} from "../src/lib/console/renderer";
import {
    appendActivity,
    authFailureActivity,
    type ConsoleActivity,
} from "../src/lib/console/activity";

const snapshot: DashboardSnapshot = {
    role: "primary",
    draining: false,
    connections: 4,
    playing: 2,
    waiting: 1,
    spectators: 1,
    other: 0,
    peers: [
        {
            role: "Primary",
            url: "https://primary.example.com",
            local: true,
            connected: false,
        },
        {
            role: "Secondary",
            url: "https://worker.example.com/ws",
            local: false,
            connected: true,
            lastContactAt: 9000,
            rttMs: 12,
        },
        {
            role: "Fallback",
            url: "https://render.example.com",
            local: false,
            connected: false,
        },
    ],
};
const frame = (changes: Partial<Parameters<typeof renderDashboard>[0]> = {}) =>
    renderDashboard({
        width: 100,
        height: 60,
        now: 10000,
        uptime: 100,
        port: 3001,
        rooms: [],
        events: [],
        latencySamples: [],
        roomIssues: new Map(),
        snapshot,
        color: false,
        ...changes,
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
    const peers = snapshot.peers.map((p, i) =>
        i === 1
            ? {
                  ...p,
                  lastContactAt: 1000,
                  lastReplication: { at: 9000, ok: false },
              }
            : p,
    );
    const output = frame({ snapshot: { ...snapshot, peers } });
    assert.match(output, /Awaiting RPC/);
    assert.match(output, /Last replication: Failed/);
});
test("viewport is bounded and terminal controls in activity are sanitized", () => {
    const events = [
        { context: "ROOM", message: "hello\x1b[2J\nworld", at: 10000 },
    ];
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

test("adjacent identical events aggregate before eviction and keep the latest timestamp", () => {
    const events: ConsoleActivity[] = [];
    appendActivity(events, { context: "SERVER", message: "ready", at: 1 }, 3);
    for (let i = 2; i < 102; i++)
        appendActivity(
            events,
            { context: "ERROR", message: "rejected", at: i },
            3,
        );
    assert.equal(events.length, 2);
    assert.equal(events[1].count, 100);
    assert.equal(events[1].at, 101);
    appendActivity(
        events,
        { context: "SERVER", message: "rejected", at: 102 },
        3,
    );
    appendActivity(
        events,
        { context: "ERROR", message: "rejected", at: 103 },
        3,
    );
    assert.equal(events.length, 3);
    assert.equal(events[0].count, 100);
    assert.equal(events[2].count, undefined);
    assert.match(frame({ events }), /ERROR  x100  rejected/);
});

test("authentication errors display red with distinct causes and latest correlation ID", () => {
    const events: ConsoleActivity[] = [];
    const record = {
        diagnosticCode: "ROOM_ACCESS_HTTP_ERROR",
        phase: "room_access",
        operation: "route",
        upstreamStatus: 401,
        upstreamCode: "PGRST301",
        diagnosticId: "3c789c1f-91af-4be0-8df3-0e0e6d3fb402",
        jwtToken: "private-secret",
    };
    appendActivity(events, authFailureActivity(record, 1), 12);
    const latest = "3c789c1f-91af-4be0-8df3-0e0e6d3fb403";
    appendActivity(
        events,
        authFailureActivity({ ...record, diagnosticId: latest }, 2),
        12,
    );
    assert.equal(events[0].diagnosticId, latest);
    assert.equal(events[0].count, 2);
    appendActivity(
        events,
        authFailureActivity({ ...record, upstreamStatus: 403 }, 3),
        12,
    );
    assert.equal(events.length, 2);
    const output = frame({ events, color: true, width: 200 });
    assert.ok(output.includes("\x1b[31mERROR  \x1b[0m"));
    assert.ok(output.includes("\x1b[31mx2  \x1b[0m"));
    assert.match(
        output,
        /ROOM_ACCESS_HTTP_ERROR · room_access · route · HTTP 401 · PGRST301/,
    );
    assert.match(output, /HTTP 403/);
    assert.match(output, new RegExp(latest));
    assert.doesNotMatch(output, /private-secret/);
    const monochrome = frame({ events, color: false, width: 200 });
    assert.doesNotMatch(monochrome, /\x1b/);
    assert.match(monochrome, /ERROR  x2/);
    assert.deepEqual(
        authFailureActivity(
            {
                diagnosticCode: "private-secret",
                phase: "private-secret",
                upstreamCode: "private-secret",
                diagnosticId: "private-secret",
            },
            1,
        ),
        {
            context: "ERROR",
            at: 1,
            diagnosticId: undefined,
            message: "AUTH_FAILED",
        },
    );
});

test("JWT configuration mismatch is visible in the terminal without key material", () => {
    const activity = authFailureActivity(
        {
            diagnosticCode: "JWT_CONFIG_KID_MISMATCH",
            phase: "room_token",
            operation: "route",
            key: "secret",
        },
        1,
    );
    assert.equal(activity.context, "ERROR");
    assert.equal(
        activity.message,
        "JWT_CONFIG_KID_MISMATCH · room_token · route",
    );
});
