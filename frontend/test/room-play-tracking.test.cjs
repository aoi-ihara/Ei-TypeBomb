/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const roomId = "09059604-4740-4cdf-83a8-00e902940ec9";
const userId = "0e8e7a1f-8be3-4e00-8f04-e7fd14d3efee";

function load({
    user = null,
    authFailure = false,
    rpcFailure = false,
    rpcWait,
} = {}) {
    const calls = [];
    const errors = [];
    const exports = {};
    const dependencies = {
        "server-only": {},
        "@/lib/server-console": { serverError: (...args) => errors.push(args) },
        "@/lib/auth/session": {
            getUser: async () => {
                if (authFailure) throw Error("auth unavailable");
                return user;
            },
        },
        "@/lib/db/server": {
            createAdminClient: async () => ({
                async rpc(name, args) {
                    calls.push({ name, args: { ...args } });
                    if (rpcWait) await rpcWait;
                    return {
                        error: rpcFailure
                            ? Error("database unavailable")
                            : null,
                    };
                },
            }),
        },
        "validator/es/lib/isUUID": {
            default: (value) => value === roomId,
            __esModule: true,
        },
    };
    vm.runInNewContext(
        ts.transpileModule(
            readFileSync(
                path.join(__dirname, "../lib/room/analytics.ts"),
                "utf8",
            ),
            {
                compilerOptions: {
                    target: ts.ScriptTarget.ES2017,
                    module: ts.ModuleKind.CommonJS,
                    esModuleInterop: true,
                },
            },
        ).outputText,
        {
            exports,
            console: { error: (...args) => errors.push(args) },
            require(id) {
                if (!(id in dependencies))
                    throw Error(`Unexpected dependency ${id}`);
                return dependencies[id];
            },
        },
    );
    return { record: exports.recordRoomPlay, calls, errors };
}

test("guest and signed-in entries record online and offline plays", async () => {
    for (const user of [null, userId]) {
        for (const mode of ["online", "offline"]) {
            const h = load({ user });
            await h.record(roomId, mode);
            assert.deepEqual(h.calls, [
                {
                    name: "record_ei_typebomb_room_play",
                    args: {
                        p_room_id: roomId,
                        p_user_id: user,
                        p_play_mode: mode,
                    },
                },
            ]);
        }
    }
});

test("missing or failed identity lookup still records a guest play", async () => {
    const h = load({ authFailure: true });
    await h.record(roomId, "offline");
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].args.p_user_id, null);
});

test("invalid room or mode does not write; RPC failure does not block entry", async () => {
    const h = load({ rpcFailure: true });
    await h.record("invalid", "online");
    await h.record(roomId, "invalid");
    assert.equal(h.calls.length, 0);
    await h.record(roomId, "online");
    assert.equal(h.calls.length, 1);
    assert.equal(h.errors.length, 1);
});

test("entry waits for the play write to settle", async () => {
    let release;
    const rpcWait = new Promise((resolve) => {
        release = resolve;
    });
    const h = load({ rpcWait });
    let settled = false;
    const recording = h.record(roomId, "offline").then(() => {
        settled = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.calls.length, 1);
    assert.equal(settled, false);
    release();
    await recording;
    assert.equal(settled, true);
});
