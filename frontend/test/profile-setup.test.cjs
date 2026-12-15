const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

function load(path, mocks) {
    const exports = {};
    const code = ts.transpileModule(
        readFileSync(join(__dirname, "..", path), "utf8"),
        {
            compilerOptions: { module: ts.ModuleKind.CommonJS },
        },
    ).outputText;
    vm.runInNewContext(code, {
        exports,
        console: { error() {} },
        crypto: { randomUUID: () => "test-room-id" },
        require(id) {
            if (id === "@/lib/server-console") return { serverError() {} };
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
        "../db/server": {
            createAdminClient: async () => {
                writes++;
                throw Error("write attempted");
            },
        },
        "../auth/session": { getUser: async () => "owner" },
        "@/lib/profile/public-profiles": {
            getRoomOwnerProfile: async () => {
                if (lookupError) throw lookupError;
                return profile;
            },
        },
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

test("new Web sets are private without a password and analytics matches", async () => {
    const writes = [];
    const events = [];
    const callbacks = [];
    const { createNewRoom } = load("lib/room/create.ts", {
        "./revalidate": { revalidateRoomContent() {} },
        "./get": { invalidatePublicRooms() {} },
        "./room-data-cache": { invalidateRoomDataCache() {} },
        "@/lib/auth/sign-in-url": {},
        "next/server": { after: (callback) => callbacks.push(callback) },
        "../db/server": {
            createAdminClient: async () => ({
                from(table) {
                    assert.equal(table, "rooms");
                    return {
                        insert(data) {
                            writes.push(JSON.parse(JSON.stringify(data)));
                            return {
                                select: () => ({
                                    single: async () => ({
                                        data: {
                                            id: data.id,
                                            link: "test-link",
                                        },
                                        error: null,
                                    }),
                                }),
                            };
                        },
                    };
                },
            }),
        },
        "../auth/session": { getUser: async () => "owner" },
        "@/lib/profile/public-profiles": {
            getRoomOwnerProfile: async () => ({ username: "owner" }),
        },
        "@/lib/profile/setup-path": {},
        "./urls": { getRoomPath: () => "/@owner/test-link/edit" },
        "next/navigation": {},
        "@/lib/posthog-server": {
            getPostHogClient: () => ({
                capture: (event) => events.push(event),
                shutdown: async () => {},
            }),
        },
    });
    assert.equal(await createNewRoom(), "/@owner/test-link/edit");
    assert.deepEqual(writes, [
        { id: "test-room-id", user_id: "owner", visibility: "private" },
    ]);
    assert.equal(callbacks.length, 1);
    await callbacks[0]();
    assert.equal(events.length, 1);
    assert.equal(events[0].properties.visibility, "private");
});

function setup({
    user = "owner",
    existing = false,
    lookupError = null,
    insertError = null,
    raced = false,
} = {}) {
    const writes = [];
    let reads = 0;
    const client = {
        from(table) {
            assert.equal(table, "user_profiles");
            return {
                select: () => ({
                    eq: (key, value) => {
                        assert.equal(key, "user_id");
                        assert.equal(value, user);
                        return {
                            maybeSingle: async () => ({
                                data:
                                    existing || (++reads > 1 && raced)
                                        ? { user_id: user }
                                        : null,
                                error: lookupError,
                            }),
                        };
                    },
                }),
                insert: async (data) => {
                    writes.push(JSON.parse(JSON.stringify(data)));
                    return { error: insertError };
                },
            };
        },
    };
    const { completeProfile } = load("lib/profile/setup.ts", {
        "@/lib/db/server": { createClient: async () => client },
        "@/lib/auth/session": { getUser: async () => user },
        "@/lib/auth/validator": {
            validateUsername: (v) =>
                v === "new-user" ? null : "invalid username",
            validateDisplayName: (v) =>
                v.trim() ? null : "invalid display name",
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
    // The authenticated DB default supplies user_id; the client must not send it.
    assert.deepEqual(f.writes, [
        { username: "new-user", display_name: "New User" },
    ]);
});

test("profile setup rejects guests, invalid values, and lookup errors without writes", async () => {
    for (const [options, username] of [
        [{ user: null }, "new-user"],
        [{}, "invalid"],
        [{ lookupError: {} }, "new-user"],
    ]) {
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
    assert.match(
        await conflict.completeProfile("new-user", "New User"),
        /すでに使用/,
    );
    const race = setup({ insertError: { code: "23505" }, raced: true });
    assert.equal(await race.completeProfile("new-user", "New User"), null);
});

test("URL routing accepts the same hyphenated usernames as signup", () => {
    const { getRoomPath } = load("lib/room/urls.ts", {});
    assert.equal(
        getRoomPath({ id: "id", ownerUsername: "new-user" }, "edit"),
        "/@new-user/id/edit",
    );
});

function signup({
    credential = "hash.abc",
    taken = false,
    invalid = false,
    missingSession = false,
    insertError = null,
    existing = false,
} = {}) {
    const calls = [];
    const writes = [];
    const state = load("lib/auth/signup-confirm-state.ts", {});
    const client = {
        auth: {
            verifyOtp: async (params) => {
                calls.push(["verify", JSON.parse(JSON.stringify(params))]);
                return {
                    data: {
                        session: missingSession
                            ? null
                            : { user: { id: "verified-owner" } },
                    },
                    error: invalid ? { code: "otp_expired" } : null,
                };
            },
            exchangeCodeForSession: async (code) => {
                calls.push(["exchange", code]);
                return {
                    data: { session: { user: { id: "verified-owner" } } },
                    error: null,
                };
            },
        },
        from(table) {
            assert.equal(table, "user_profiles");
            return {
                select: () => ({
                    eq: (key, value) => ({
                        maybeSingle: async () => {
                            calls.push([key, value]);
                            if (key === "username")
                                return {
                                    data: taken ? { username: value } : null,
                                    error: null,
                                };
                            assert.equal(key, "user_id");
                            assert.equal(value, "verified-owner");
                            return {
                                data: existing ? { user_id: value } : null,
                                error: null,
                            };
                        },
                    }),
                }),
                insert: async (data) => {
                    calls.push(["insert"]);
                    writes.push(JSON.parse(JSON.stringify(data)));
                    return { error: insertError };
                },
            };
        },
    };
    const { confirmSignupProfile } = load("lib/profile/setup.ts", {
        "@/lib/db/server": { createClient: async () => client },
        "@/lib/auth/session": {
            getUser: async () => {
                throw Error("must not use a previous session");
            },
        },
        "@/lib/auth/validator": {
            validateUsername: (v) =>
                v === "new-user" ? null : "invalid username",
            validateDisplayName: (v) =>
                v.trim() ? null : "invalid display name",
        },
        "@/lib/room/revalidate": {
            revalidateRoomContent() {
                calls.push(["revalidate"]);
            },
        },
        "@/lib/auth/signup-confirm-state": state,
        "next/headers": {
            cookies: async () => ({
                get: (name) => {
                    assert.equal(name, state.SIGNUP_CONFIRM_COOKIE);
                    return { value: credential };
                },
                set: (name, value, options) => {
                    assert.equal(name, state.SIGNUP_CONFIRM_COOKIE);
                    assert.equal(value, "");
                    assert.equal(options.path, state.SIGNUP_CONFIRM_PATH);
                    assert.equal(options.maxAge, 0);
                    calls.push(["clear"]);
                },
            }),
        },
        "next/navigation": {
            redirect: (url) => {
                throw Error("redirect:" + url);
            },
        },
    });
    return { submit: confirmSignupProfile, calls, writes };
}

test("signup validates inputs and username availability before consuming the token", async () => {
    for (const [options, username] of [
        [{}, "invalid"],
        [{ taken: true }, "new-user"],
        [{ credential: "" }, "new-user"],
    ]) {
        const f = signup(options);
        assert.ok((await f.submit(username, "Name")).error);
        assert.equal(
            f.calls.some(([op]) => op === "verify" || op === "exchange"),
            false,
        );
        assert.equal(f.writes.length, 0);
    }
});

test("expired or sessionless signup never inserts a profile", async () => {
    for (const options of [{ invalid: true }, { missingSession: true }]) {
        const f = signup(options);
        assert.ok((await f.submit("new-user", "Name")).error);
        assert.equal(f.writes.length, 0);
        assert.equal(
            f.calls.some(([op]) => op === "clear"),
            false,
        );
    }
});

test("verified signup creates a profile for the verified account and consumes the staged credential", async () => {
    for (const credential of ["hash.abc", "code.abc"]) {
        const f = signup({ credential });
        await assert.rejects(
            f.submit("new-user", " New Name "),
            /redirect:\/mine/,
        );
        assert.deepEqual(f.writes, [
            { username: "new-user", display_name: "New Name" },
        ]);
        assert.deepEqual(
            f.calls.map(([op]) => op),
            [
                "username",
                credential.startsWith("hash") ? "verify" : "exchange",
                "clear",
                "user_id",
                "insert",
                "revalidate",
            ],
        );
    }
});

test("a failed profile write after verification resumes in authenticated profile setup", async () => {
    const f = signup({ insertError: { code: "23505" } });
    await assert.rejects(
        f.submit("new-user", "Name"),
        /redirect:\/sign-up\/profile\?retry=true/,
    );
    assert.equal(f.calls.filter(([op]) => op === "verify").length, 1);
    assert.equal(f.writes.length, 1);
});

test("an existing verified profile is not overwritten", async () => {
    const f = signup({ existing: true });
    await assert.rejects(f.submit("new-user", "Name"), /redirect:\/mine/);
    assert.equal(f.writes.length, 0);
});
