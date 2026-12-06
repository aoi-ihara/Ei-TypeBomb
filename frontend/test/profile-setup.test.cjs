const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

function load(path, mocks) {
    const exports = {};
    const code = ts.transpileModule(readFileSync(join(__dirname, "..", path), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(code, {
        exports, console: { error() {} },
        require(id) {
            if (id in mocks) return mocks[id];
            throw new Error("Unexpected module " + id);
        },
    });
    return exports;
}

const setupPath = "/sign-up/profile?createRoom=true";
function roomCreation(profile, lookupError) {
    let writes = 0;
    const create = load("lib/room/create.ts", {
        "./revalidate": { revalidateRoomContent() {} },
        "./get": { invalidatePublicRooms() {} },
        "./room-data-cache": { invalidateRoomDataCache() {} },
        "@/lib/auth/sign-in-url": { getSignInUrl: () => "/sign-in" },
        "next/server": { after() {} },
        "../db/server": { createAdminClient: async () => { writes++; throw Error("write attempted"); } },
        "../auth/session": { getUser: async () => "owner" },
        "@/lib/profile/public-profiles": { getRoomOwnerProfile: async () => {
            if (lookupError) throw lookupError;
            return profile;
        } },
        "@/lib/profile/setup-path": { ROOM_PROFILE_SETUP_PATH: setupPath },
        "./urls": {},
        "next/navigation": {},
        "@/lib/posthog-server": {},
    });
    return { create: create.createNewRoom, writes: () => writes };
}

test("room creation requires a profile before any privileged write", async () => {
    const missing = roomCreation(null);
    assert.equal(await missing.create(), setupPath);
    assert.equal(missing.writes(), 0);
    const unavailable = roomCreation(null, Error("lookup unavailable"));
    await assert.rejects(unavailable.create(), /lookup unavailable/);
    assert.equal(unavailable.writes(), 0);
    const configured = roomCreation({ username: "owner" });
    await assert.rejects(configured.create(), /write attempted/);
    assert.equal(configured.writes(), 1);
});

function setup({ user = "owner", existing = false, lookupError = null, insertError = null, raced = false } = {}) {
    const writes = [];
    let reads = 0;
    const client = {
        from(table) {
            assert.equal(table, "user_profiles");
            return {
                select: () => ({ eq: (key, value) => {
                    assert.equal(key, "user_id");
                    assert.equal(value, user);
                    return { maybeSingle: async () => ({
                        data: existing || (++reads > 1 && raced) ? { user_id: user } : null,
                        error: lookupError,
                    }) };
                } }),
                insert: async (data) => { writes.push(JSON.parse(JSON.stringify(data))); return { error: insertError }; },
            };
        },
    };
    const { completeProfile } = load("lib/profile/setup.ts", {
        "@/lib/db/server": { createClient: async () => client },
        "@/lib/auth/session": { getUser: async () => user },
        "@/lib/auth/validator": {
            validateUsername: (v) => v === "new-user" ? null : "invalid username",
            validateDisplayName: (v) => v.trim() ? null : "invalid display name",
        },
        "@/lib/room/revalidate": { revalidateRoomContent() {} },
        "next/headers": {},
        "next/navigation": {},
        "@/lib/auth/signup-confirm-state": {},
    });
    return { completeProfile, writes };
}

test("profile setup writes only the verified user's own profile", async () => {
    const f = setup();
    assert.equal(await f.completeProfile("new-user", " New User "), null);
    assert.deepEqual(f.writes, [{ user_id: "owner", username: "new-user", display_name: "New User" }]);
});

test("profile setup rejects guests, invalid values, and lookup errors without writes", async () => {
    for (const [options, username] of [[{ user: null }, "new-user"], [{}, "invalid"], [{ lookupError: {} }, "new-user"]]) {
        const f = setup(options);
        assert.ok(await f.completeProfile(username, "New User"));
        assert.equal(f.writes.length, 0);
    }
});

test("existing profiles are never overwritten and concurrent completion is safe", async () => {
    const f = setup({ existing: true });
    assert.equal(await f.completeProfile("new-user", "New User"), null);
    assert.equal(f.writes.length, 0);
    const conflict = setup({ insertError: { code: "23505" } });
    assert.match(await conflict.completeProfile("new-user", "New User"), /すでに使用/);
    const race = setup({ insertError: { code: "23505" }, raced: true });
    assert.equal(await race.completeProfile("new-user", "New User"), null);
});

test("URL routing accepts the same hyphenated usernames as signup", () => {
    const { getRoomPath } = load("lib/room/urls.ts", {});
    assert.equal(getRoomPath({ id: "id", ownerUsername: "new-user" }, "edit"), "/@new-user/id/edit");
});
