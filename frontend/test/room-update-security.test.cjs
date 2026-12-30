/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, dependencies, globals = {}) {
    const exports = {};
    vm.runInNewContext(
        ts.transpileModule(
            readFileSync(path.join(__dirname, "..", file), "utf8"),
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
            console,
            ...globals,
            require(id) {
                if (!(id in dependencies))
                    throw Error(`Unexpected dependency ${id}`);
                return dependencies[id];
            },
        },
    );
    return exports;
}

const studyFormats = require("../../backend/shared/study-formats.ts");
const validators = load("lib/auth/validator.ts", {
    "../room/item-limits.mjs": require("../lib/room/item-limits.mjs"),
    "../../../backend/shared/displayName": require("../../backend/shared/displayName.ts"),
});
const roomColumns = load("../backend/shared/room.ts", {
    "./study-formats": studyFormats,
});
const keywordSearch = load("lib/room/keyword-search.ts", {}, { Intl });
const examSearch = load("lib/room/exam-search.ts", {
    "./keyword-search": keywordSearch,
});
const listSearch = load("lib/room/list-search.ts", {
    "./exam-search": examSearch,
});
const listView = load("lib/room/list-view.ts", {});
const mcpTagSearch = load("lib/room/mcp-tag-search.ts", {});
const searchLimits = load("lib/room/search-limits.ts", {});
const tagMaster = [
    {
        category: "subject",
        tags: ["english", "math"],
        question_template: "Is it {{tag}}?",
        weight: 1,
    },
];

function editor({
    user = "owner",
    owner = "owner",
    version = 3,
    busy = false,
    race = false,
    lookupError = false,
    profile = { username: "owner.profile" },
    visibility = "private",
    hasPassword = false,
    collections = {
        publicRooms: [],
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    },
    searchResult = { ids: [] },
    masterUnavailable = false,
    learningUnavailable = false,
    learningHidden = false,
    learningLimited = false,
    learningRowLimited = false,
} = {}) {
    const calls = [],
        writes = [],
        telemetry = [],
        searches = [],
        learningReads = [];
    let masterReads = 0,
        masterFailed = masterUnavailable;
    const snapshots = new Map();
    let filters = {},
        writing = false;
    const db = {
        async rpc(name, args) {
            if (name === "room_has_password") {
                assert.equal(args.p_room_id, "room");
                return { data: hasPassword };
            }
            assert.equal(name, "write_room");
            assert.equal(args.p_user_id, "owner");
            if (args.p_expected_version !== null)
                assert.equal(args.p_expected_version, 3);
            assert.ok(
                args.p_patch.items instanceof Array ||
                    Array.isArray(args.p_patch.items),
            );
            writes.push({ ...args.p_patch });
            calls.push("write");
            return {
                data: race
                    ? null
                    : {
                          id: "room",
                          edit_version: 4,
                          link: args.p_patch.link ?? "custom-room",
                          disabled_formats: args.p_patch.disabled_formats ?? [
                              "typing",
                          ],
                          has_password:
                              "password" in args.p_patch
                                  ? typeof args.p_patch.password === "string"
                                  : hasPassword,
                      },
            };
        },
        from(table) {
            assert.equal(table, "rooms");
            filters = {};
            writing = false;
            const query = {
                select(columns) {
                    if (!writing && columns.includes("items")) {
                        assert.ok(columns.includes("items:room_item_data"));
                    }
                    return query;
                },
                eq(key, value) {
                    filters[key] = value;
                    return query;
                },
                update(data) {
                    writing = true;
                    writes.push({ ...data });
                    return query;
                },
                async maybeSingle() {
                    calls.push(writing ? "write" : "lookup");
                    if (writing) {
                        assert.equal(filters.user_id, "owner");
                        assert.equal(filters.edit_version, 3);
                        return {
                            data: race ? null : { id: "room", edit_version: 4 },
                        };
                    }
                    return {
                        data:
                            (filters.id === "room" ||
                                filters.link === "custom-room") &&
                            filters.user_id === owner
                                ? {
                                      id: "room",
                                      link: "custom-room",
                                      items: [],
                                      edit_version: version,
                                      visibility,
                                      disabled_formats: ["typing"],
                                  }
                                : null,
                        error: lookupError
                            ? Error("database unavailable")
                            : null,
                    };
                },
            };
            return query;
        },
    };
    const prepared = load("lib/room/prepare-update.ts", {
        "@/lib/server-console": { serverError() {} },
        "../../../backend/shared/room": roomColumns,
        "./readings": { prepareItemReadings: async (items) => items },
    });
    const partial = load("lib/room/partial-update.ts", {
        "./item-limits.mjs": require("../lib/room/item-limits.mjs"),
        "../auth/validator": validators,
    });
    const action = load("lib/room/update.ts", {
        "@/lib/server-console": { serverError() {} },
        "../../../backend/shared/study-formats": studyFormats,
        "./prepare-update": prepared,
        "./partial-update": partial,
        "./revalidate": {
            revalidateRoomContent() {
                calls.push("revalidate");
            },
        },
        "./get": {
            invalidatePublicRooms: async () => calls.push("invalidate"),
        },
        "./room-data-cache": {
            invalidateRoomDataCache: async (...keys) =>
                calls.push("invalidate-room:" + keys.join(",")),
            blockRoomDataCache: async (...keys) => {
                calls.push("block-room:" + keys.join(","));
                return "blocked:test";
            },
            releaseRoomDataCache: async (...args) =>
                calls.push("release-room:" + args.join(",")),
        },
        "@/lib/auth/sign-in-url": { getSignInUrl: () => "/sign-in" },
        "../db/server": { createAdminClient: async () => db },
        "../auth/session": {
            getUser: async () => {
                calls.push("auth");
                return user;
            },
        },
        "next/navigation": {
            redirect() {
                throw Error("redirect");
            },
        },
        "../auth/hash": {
            hashPassword: async (password) => {
                calls.push("hash");
                assert.equal(password, "password123");
                return busy ? null : "argon2-hash";
            },
        },
        "@/lib/posthog-server": {
            getPostHogClient: () => ({
                capture() {},
                shutdown: async () => {},
            }),
        },
        "../auth/validator": validators,
    });
    class McpLearningRateLimitError extends Error {}
    class McpLearningRowLimitError extends Error {}
    const route = load(
        "app/(api)/api/mcp/route.ts",
        {
            "../../../../../backend/shared/room": roomColumns,
            "../../../../../backend/shared/study-formats": studyFormats,
            "@posthog/mcp": {
                PostHogMCP: class extends require("@posthog/mcp").PostHogMCP {
                    captureToolCall(event) {
                        telemetry.push(event);
                    }
                    captureToolsList() {}
                    async flush() {}
                },
            },
            "@/lib/mcp/descriptions": {
                getMcpPresentation: async (tools, instructions) => ({
                    tools,
                    instructions,
                }),
            },
            "@/lib/room/item-limits.mjs": require("../lib/room/item-limits.mjs"),
            "@/lib/room/urls": load("lib/room/urls.ts", {}),
            "@/lib/profile/public-profiles": {
                getRoomOwnerProfile: async () => profile,
            },
            "@/lib/profile/setup-path": load("lib/profile/setup-path.ts", {}),
            "@/lib/config/base-url": {
                getEtbUrl: (p) => "https://ei-typebomb.com" + p,
            },
            "@/lib/mcp/oauth": {
                authenticateMcpRequest: async () =>
                    user ? { userId: user } : null,
                unauthorizedMcpResponse: () => ({ unauthorized: true }),
            },
            "next/server": {
                NextResponse: class extends Response {
                    static json(body) {
                        return body;
                    }
                },
            },
            "@/lib/db/server": { createAdminClient: async () => db },
            "@/lib/auth/hash": {
                hashPassword: async (password) => {
                    calls.push("hash");
                    assert.equal(password, "password123");
                    return busy ? null : "argon2-hash";
                },
            },
            "@/lib/auth/validator": validators,
            "@/lib/room/readings": {
                prepareItemReadings: async (items) => items,
            },
            "@/lib/room/prepare-update": prepared,
            "@/lib/room/get": {
                invalidatePublicRooms: async () => calls.push("invalidate"),
            },
            "@/lib/room/room-data-cache": {
                invalidateRoomDataCache: async (...keys) =>
                    calls.push("invalidate-room:" + keys.join(",")),
                blockRoomDataCache: async (...keys) => {
                    calls.push("block-room:" + keys.join(","));
                    return "blocked:test";
                },
                releaseRoomDataCache: async (...args) =>
                    calls.push("release-room:" + args.join(",")),
            },
            "@/lib/room/revalidate": { revalidateRoomContent() {} },
            "@/lib/room/list-data": {
                getRoomCollectionsForUser: async (id) => {
                    assert.equal(id, user);
                    return collections;
                },
            },
            "@/lib/room/list-view": listView,
            "@/lib/room/list-search": listSearch,
            "@/lib/room/mcp-search-pages": {
                saveSearchPage: async (id, view, query, ids) => {
                    const token = "test-token";
                    snapshots.set(
                        JSON.stringify([id, view, query, token]),
                        ids,
                    );
                    return token;
                },
                readSearchPage: async (id, view, query, token) =>
                    snapshots.get(JSON.stringify([id, view, query, token])) ??
                    null,
            },
            "@/lib/room/list-queries": {
                getSavedRoomsForUser: async (id, ids) => {
                    assert.equal(id, user);
                    const rooms = new Map(
                        [
                            ...collections.publicRooms,
                            ...collections.savedRooms,
                            ...collections.myRooms,
                        ].map((room) => [room.id, room]),
                    );
                    return ids.flatMap((key) =>
                        rooms.has(key) ? [rooms.get(key)] : [],
                    );
                },
            },
            "@/lib/mcp/learning-status-server": {
                McpLearningRateLimitError,
                McpLearningRowLimitError,
                loadMcpLearningStatuses: async (id, ids, view, snapshot) => {
                    assert.equal(id, user);
                    learningReads.push({
                        id,
                        ids: Array.from(ids),
                        view,
                        ...(snapshot
                            ? { snapshot: JSON.parse(JSON.stringify(snapshot)) }
                            : {}),
                    });
                    if (learningLimited) throw new McpLearningRateLimitError();
                    if (learningRowLimited)
                        throw new McpLearningRowLimitError();
                    if (learningUnavailable) throw Error("memory unavailable");
                    return new Map(
                        learningHidden
                            ? []
                            : ids.map((roomId) => [
                                  roomId,
                                  {
                                      total_items: snapshot
                                          ? snapshot.items.length
                                          : 2,
                                      learned_items: snapshot ? 0 : 1,
                                      average_retention: snapshot ? null : 0.5,
                                  },
                              ]),
                    );
                },
            },
            "@/lib/room/search-limits": searchLimits,
            "@/lib/room/mcp-tag-search": mcpTagSearch,
            "@/lib/room/mcp-tag-search-server": {
                loadMcpTagMaster: async () => {
                    masterReads++;
                    if (masterFailed) throw Error("tag master unavailable");
                    return tagMaster;
                },
                rankMcpPublicTags: async (userId, query, tags) => {
                    searches.push({
                        query,
                        userId,
                        tags: JSON.parse(JSON.stringify(tags)),
                    });
                    return searchResult;
                },
            },
        },
        {
            TextEncoder,
            Buffer,
            performance,
            URL,
            process: {
                env: { NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE: "test" },
            },
            crypto: require("node:crypto"),
        },
    );
    return {
        update: action.updateRoomFromId,
        calls,
        writes,
        telemetry,
        searches,
        learningReads,
        masterReads: () => masterReads,
        failTagMaster: () => {
            masterFailed = true;
        },
        requestMcp: (method) =>
            route[method](
                new Request("https://ei-typebomb.com/api/mcp", { method }),
            ),
        listTools: () =>
            route.POST({
                headers: new Map([["content-type", "application/json"]]),
                text: async () =>
                    JSON.stringify({
                        jsonrpc: "2.0",
                        id: 1,
                        method: "tools/list",
                    }),
            }),
        mcp: (args, name = "update_set") =>
            route.POST({
                headers: new Map([["content-type", "application/json"]]),
                text: async () =>
                    JSON.stringify({
                        jsonrpc: "2.0",
                        id: 1,
                        method: "tools/call",
                        params: { name, arguments: args },
                    }),
            }),
    };
}

test("anonymous, non-owner, missing room, stale version and lookup failure never hash", async () => {
    for (const [options, id] of [
        [{ user: null }, "room"],
        [{ owner: "another" }, "room"],
        [{}, "missing"],
        [{ version: 4 }, "room"],
        [{ lookupError: true }, "room"],
    ]) {
        const h = editor(options);
        if (options.user === null)
            await assert.rejects(
                h.update({ id, password: "password123" }, 3),
                /redirect/,
            );
        else
            assert.notEqual(
                (await h.update({ id, password: "password123" }, 3)).status,
                "saved",
            );
        assert.ok(!h.calls.includes("hash"));
        assert.equal(h.writes.length, 0);
    }
});

test("valid owner hashes after authorization and preserves the conditional edit write", async () => {
    const h = editor();
    const result = await h.update({ id: "room", password: "password123" }, 3);
    assert.equal(result.status, "saved");
    assert.equal(result.editVersion, 4);
    assert.deepEqual(h.calls.slice(0, 4), ["auth", "lookup", "hash", "write"]);
    assert.equal(h.writes[0].password, "argon2-hash");
    const race = editor({ race: true });
    assert.equal(
        (await race.update({ id: "room", password: "password123" }, 3)).status,
        "conflict",
    );
    assert.ok(!race.calls.includes("invalidate"));
});

test("password retention, clearing and invalid values preserve existing semantics", async () => {
    for (const patch of [
        { password: null },
        { visibility: "public", password: "x" },
        { visibility: "unlisted", password: "password123" },
        { visibility: "private" },
    ]) {
        const h = editor();
        assert.equal(
            (await h.update({ id: "room", ...patch }, 3)).status,
            "saved",
        );
        assert.ok(!h.calls.includes("hash"));
        if (patch.visibility === "private")
            assert.ok(!("password" in h.writes[0]));
        else assert.equal(h.writes[0].password, null);
    }
    for (const password of ["", "short", "x".repeat(65)]) {
        const h = editor();
        assert.equal(
            (await h.update({ id: "room", password }, 3)).status,
            "error",
        );
        assert.ok(!h.calls.includes("hash"));
        assert.equal(h.writes.length, 0);
    }
    const h = editor();
    assert.equal(
        (await h.update({ id: "room", password: "password123" }, -1)).status,
        "error",
    );
    assert.ok(!h.calls.includes("hash"));
});

test("busy admission never clears or writes a password", async () => {
    const h = editor({ busy: true });
    assert.equal(
        (await h.update({ id: "room", password: "password123" }, 3)).status,
        "error",
    );
    assert.equal(h.writes.length, 0);
});

test("MCP create_set accepts optional private passwords and returns only password status", async () => {
    for (const [args, expected] of [
        [{ visibility: "private" }, undefined],
        [{ visibility: "private", password: null }, null],
        [{ visibility: "private", password: "password123" }, "argon2-hash"],
        [{ visibility: "public", password: "x" }, null],
        [{ visibility: "unlisted", password: "password123" }, null],
    ]) {
        const h = editor();
        const response = await h.mcp(args, "create_set");
        assert.equal(response.result.isError, undefined);
        assert.equal(h.writes[0].password, expected);
        assert.equal(h.calls.includes("hash"), expected === "argon2-hash");
        const set = response.result.structuredContent.set;
        assert.equal(set.has_password, expected === "argon2-hash");
        assert.ok(!("password" in set));
    }
});

test("MCP update_set preserves, clears or sets a private password and clears on visibility change", async () => {
    for (const [args, expected, previousVisibility] of [
        [{ visibility: "private" }, undefined, "private"],
        [{ password: null }, null, "private"],
        [{ password: "password123" }, "argon2-hash", "private"],
        [{ visibility: "private", password: null }, null, "public"],
        [{ visibility: "public" }, null, "private"],
        [{ visibility: "unlisted", password: "x" }, null, "private"],
        [{ password: "password123" }, null, "public"],
    ]) {
        const h = editor({
            visibility: previousVisibility,
            hasPassword: previousVisibility === "private",
        });
        const response = await h.mcp({ set_id: "room", ...args });
        assert.equal(response.result.isError, undefined);
        if (expected === undefined) assert.ok(!("password" in h.writes[0]));
        else assert.equal(h.writes[0].password, expected);
        assert.equal(h.calls.includes("hash"), expected === "argon2-hash");
        assert.equal(
            response.result.structuredContent.set.has_password,
            expected === undefined || expected === "argon2-hash",
        );
        if (previousVisibility === "public" && args.visibility === "private")
            assert.ok(
                h.calls.some((call) => call.startsWith("block-room:room,")),
            );
    }
    for (const name of ["create_set", "update_set"]) {
        for (const password of ["", "short", "x".repeat(65), 123]) {
            const h = editor();
            const response = await h.mcp(
                { set_id: "room", visibility: "private", password },
                name,
            );
            assert.equal(response.result.isError, true);
            assert.equal(h.writes.length, 0);
            assert.ok(!h.calls.includes("hash"));
        }
    }
});

test("MCP password schema is nullable and stale managed descriptions cannot override the contract", async () => {
    const response = await editor().listTools();
    const tools = response.result.tools;
    for (const name of ["create_set", "update_set"]) {
        const schema = tools.find((tool) => tool.name === name).inputSchema;
        assert.deepEqual(Array.from(schema.properties.password.type), [
            "string",
            "null",
        ]);
        assert.equal(schema.properties.password.minLength, 8);
        assert.equal(schema.properties.password.maxLength, 64);
        assert.ok(!schema.required?.includes("password"));
    }
    const { getMcpPresentation } = load(
        "lib/mcp/descriptions.ts",
        {
            "@/lib/server-incidents": { reportServerIncident() {} },
            "server-only": {},
            "@/lib/posthog-prompt-options": { promptVersionOptions: {} },
            "@posthog/ai": {
                Prompts: class {
                    async get() {
                        return {
                            prompt: JSON.stringify({
                                tools: {
                                    create_room: {
                                        description: "Stale mandatory password",
                                        properties: {
                                            password: "Required",
                                            title: "Managed title",
                                        },
                                    },
                                    update_set: {
                                        description: "Stale mandatory password",
                                        properties: { password: "Required" },
                                    },
                                },
                                roomProperties: {
                                    visibility: "Private requires a password",
                                },
                            }),
                        };
                    }
                },
            },
            "posthog-node": { PostHog: class {} },
        },
        {
            process: {
                env: {
                    NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE: "test",
                    ETB_API_POSTHOG_SECRET: "test",
                },
            },
        },
    );
    const presentation = await getMcpPresentation(tools, "fallback");
    for (const name of ["create_set", "update_set"]) {
        const original = tools.find((tool) => tool.name === name);
        const rendered = presentation.tools.find((tool) => tool.name === name);
        assert.equal(rendered.description, original.description);
        for (const key of ["visibility", "password"])
            assert.equal(
                rendered.inputSchema.properties[key].description,
                original.inputSchema.properties[key].description,
            );
    }
    assert.equal(
        presentation.tools.find((tool) => tool.name === "create_set")
            .inputSchema.properties.title.description,
        "Managed title",
    );
});

test("MCP private set reads require ownership, not a password", async () => {
    for (const hasPassword of [false, true]) {
        const h = editor({ hasPassword });
        const response = await h.mcp(
            { set_identifier: "custom-room" },
            "get_set",
        );
        assert.equal(response.result.isError, undefined);
        assert.equal(
            response.result.structuredContent.set.has_password,
            hasPassword,
        );
        assert.ok(!("password" in response.result.structuredContent.set));
        const other = editor({ owner: "another", hasPassword });
        assert.equal(
            (await other.mcp({ set_identifier: "custom-room" }, "get_set"))
                .result.isError,
            true,
        );
        assert.equal(
            (await other.mcp({ set_id: "room", password: null })).result
                .isError,
            true,
        );
        assert.equal(other.writes.length, 0);
    }
});

test("MCP checks authentication before returning method restrictions", async () => {
    const guest = editor({ user: null });
    const owner = editor();
    for (const method of ["GET", "DELETE"]) {
        assert.equal((await guest.requestMcp(method)).unauthorized, true);
        const response = await owner.requestMcp(method);
        assert.equal(response.status, 405);
        assert.equal(
            response.headers.get("Allow"),
            method === "GET" ? "POST" : "POST, OPTIONS",
        );
        assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
});

test("MCP updates reject unauthorized and stale edits before hashing; owner edits save", async () => {
    const args = {
        set_id: "room",
        password: "password123",
        expected_edit_version: 3,
    };
    for (const options of [
        { user: null },
        { owner: "another" },
        { version: 4 },
        { lookupError: true },
    ]) {
        const h = editor(options);
        const response = await h.mcp(args);
        assert.ok(response.unauthorized || response.result.isError);
        assert.ok(!h.calls.includes("hash"));
        assert.equal(h.writes.length, 0);
    }
    const invalid = editor();
    assert.ok(
        (await invalid.mcp({ ...args, expected_edit_version: -1 })).result
            .isError,
    );
    assert.ok(!invalid.calls.includes("hash"));
    const h = editor();
    assert.ok(!(await h.mcp(args)).result.isError);
    assert.deepEqual(h.calls.slice(0, 3), ["lookup", "hash", "write"]);
    assert.equal(h.writes[0].password, "argon2-hash");
    for (const name of ["update_set", "create_set"]) {
        const busy = editor({ busy: true });
        const response = await busy.mcp(
            { ...args, visibility: "private" },
            name,
        );
        assert.ok(response.result.isError);
        assert.match(response.result.content[0].text, /混み合/);
        assert.ok(busy.calls.includes("hash"));
        assert.equal(busy.writes.length, 0);
    }
});

test("hashing has bounded concurrency, per-user cooldown and releases capacity on failure", async () => {
    let now = 0,
        active = 0,
        peak = 0;
    const jobs = [];
    const { hashPassword } = load(
        "lib/auth/hash.ts",
        {
            argon2: {
                argon2id: 2,
                hash() {
                    active++;
                    peak = Math.max(peak, active);
                    return new Promise((resolve, reject) =>
                        jobs.push({
                            resolve: () => {
                                active--;
                                resolve("hash");
                            },
                            reject: () => {
                                active--;
                                reject(Error("hash failed"));
                            },
                        }),
                    );
                },
            },
        },
        { Date: { now: () => now } },
    );
    const first = hashPassword("password123", "a");
    assert.equal(await hashPassword("password123", "a"), null);
    const second = hashPassword("password123", "b");
    assert.equal(await hashPassword("password123", "c"), null);
    const failed = assert.rejects(first, /hash failed/);
    jobs.shift().reject();
    await failed;
    const third = hashPassword("password123", "c");
    jobs.shift().resolve();
    jobs.shift().resolve();
    assert.equal(await second, "hash");
    assert.equal(await third, "hash");
    assert.equal(await hashPassword("password123", "a"), null);
    now = 10_001;
    const retry = hashPassword("password123", "a");
    jobs.shift().resolve();
    assert.equal(await retry, "hash");
    assert.equal(peak, 2);
});

test("cooldown storage rejects excess identities and recovers after expiry", async () => {
    let now = 0,
        calls = 0;
    const { hashPassword } = load(
        "lib/auth/hash.ts",
        {
            argon2: {
                argon2id: 2,
                hash: async () => {
                    calls++;
                    return "hash";
                },
            },
        },
        { Date: { now: () => now } },
    );
    for (let i = 0; i < 1024; i++)
        assert.equal(await hashPassword("password123", String(i)), "hash");
    assert.equal(await hashPassword("password123", "overflow"), null);
    assert.equal(calls, 1024);
    now = 10_001;
    assert.equal(await hashPassword("password123", "overflow"), "hash");
});

test("admitted password hashes remain compatible with the existing Argon2 verifier", async () => {
    const argon2 = require("argon2");
    const { hashPassword } = load("lib/auth/hash.ts", { argon2 });
    const hash = await hashPassword("password123", "verified-owner");
    assert.match(hash, /^\$argon2id\$/);
    assert.equal(await argon2.verify(hash, "password123"), true);
    assert.equal(await argon2.verify(hash, "wrong-password"), false);
});

test("MCP get_set accepts canonical room URLs without changing ownership filters", async () => {
    for (const identifier of [
        "custom-room",
        "/custom-room",
        "https://ei-typebomb.com/custom-room?ref=chat",
        "/@owner.profile/custom-room",
        "@owner.profile/custom-room",
        "https://ei-typebomb.com/@owner.profile/custom-room?ref=chat",
    ]) {
        const h = editor();
        const response = await h.mcp({ set_identifier: identifier }, "get_set");
        assert.equal(response.result.isError, undefined);
        assert.equal(response.result.structuredContent.set.link, "custom-room");
        assert.equal(response.result.structuredContent.set.has_password, false);
        assert.equal(
            response.result.structuredContent.url,
            "https://ei-typebomb.com/@owner.profile/custom-room",
        );
        assert.equal(h.telemetry[0].isError, false);
    }
    for (const identifier of [
        "https://example.org/custom-room",
        "https://ei-typebomb.com/another/path",
        "/@someone.else/custom-room",
        "/@owner.profile/custom-room/edit",
    ]) {
        const h = editor();
        const response = await h.mcp({ set_identifier: identifier }, "get_set");
        assert.equal(response.result.isError, true);
        assert.equal(h.telemetry[0].isError, false);
        assert.equal(
            h.telemetry[0].properties.$etb_tool_outcome,
            "expected_error",
        );
    }
    const notOwner = editor({ owner: "someone-else" });
    const forbidden = await notOwner.mcp(
        { set_identifier: "custom-room" },
        "get_set",
    );
    assert.equal(forbidden.result.isError, true);
    assert.equal(
        notOwner.telemetry[0].properties.$etb_error_code,
        "ROOM_NOT_FOUND",
    );
});

test("MCP separates expected failures from database failures in PostHog", async () => {
    const expected = editor();
    const missing = await expected.mcp(
        { set_identifier: "missing" },
        "get_set",
    );
    assert.equal(missing.result.isError, true);
    assert.equal("errorCode" in missing.result, false);
    assert.equal("reportToErrorTracking" in missing.result, false);
    assert.equal(expected.telemetry[0].isError, false);
    assert.equal(
        expected.telemetry[0].properties.$etb_error_code,
        "ROOM_NOT_FOUND",
    );

    const database = editor({ lookupError: true });
    const failed = await database.mcp(
        { set_identifier: "custom-room" },
        "get_set",
    );
    assert.equal(failed.result.isError, true);
    assert.equal(database.telemetry[0].isError, true);
    assert.equal(
        database.telemetry[0].properties.$etb_error_code,
        "DATABASE_ERROR",
    );
    assert.equal(
        database.telemetry[0].properties.$etb_tool_outcome,
        "server_error",
    );
});

test("successful owner and MCP updates invalidate the affected room aliases", async () => {
    const owner = editor();
    assert.equal(
        (
            await owner.update(
                { id: "room", title: "Changed", link: "new-room" },
                3,
            )
        ).status,
        "saved",
    );
    assert.ok(
        owner.calls.includes("invalidate-room:room,custom-room,new-room"),
    );
    const mcp = editor();
    assert.equal(
        (
            await mcp.mcp(
                { set_id: "room", title: "Changed", expected_edit_version: 3 },
                "update_set",
            )
        ).result.isError,
        undefined,
    );
    assert.ok(
        mcp.calls.some((call) =>
            call.startsWith("invalidate-room:room,custom-room,"),
        ),
    );
});

for (const context of [
    undefined,
    "",
    "   ",
    "The user wants to revise a learning activity.",
]) {
    test(`MCP intent captures context or falls back: ${JSON.stringify(context)}`, async () => {
        const h = editor();
        await h.mcp({
            set_id: "room",
            expected_edit_version: 3,
            title: "Private title",
            context,
        });
        const event = h.telemetry.at(-1);
        assert.equal(
            event.intentSource,
            context?.trim() ? "context_parameter" : "inferred",
        );
        assert.equal(
            event.intent,
            context?.trim() ||
                "The user is updating an owned Ei-TypeBomb set to adjust a learning activity.",
        );
        assert.ok(!event.intent.includes("Private title"));
    });
}

test("MCP advertises the SDK context argument on every tool", async () => {
    const response = await editor().listTools();
    assert.equal(response.result.tools.length, 4);
    for (const tool of response.result.tools) {
        assert.equal(tool.inputSchema.properties.context.type, "string");
        assert.ok(tool.inputSchema.required.includes("context"));
    }
});

test("MCP fallback covers each tool without copying arguments", async () => {
    for (const name of [
        "list_sets",
        "create_set",
        "get_set",
        "update_set",
        "unknown",
    ]) {
        const h = editor();
        await h.mcp({ title: 123, view: "invalid" }, name);
        const event = h.telemetry.at(-1);
        assert.equal(event.intentSource, "inferred");
        assert.ok(event.intent.length > 0);
        assert.ok(!event.intent.includes("Private title"));
    }
});

test("room link validation matches the database format and preserves reserved paths", async () => {
    const { validateLink, ROOM_LINK_PATTERN } = validators;
    assert.equal(ROOM_LINK_PATTERN, "^[a-z0-9][a-z0-9_.-]{1,62}[a-z0-9]$");
    const valid = [
        "a_b",
        "a..b",
        "a.-_b",
        "a-b",
        "123",
        "a".repeat(64),
        "12345678-1234-4234-8234-123456789abc",
    ];
    const invalid = [
        "",
        "ab",
        "a".repeat(65),
        "ABC",
        "aBc",
        "-ab",
        "ab-",
        "_ab",
        "ab_",
        ".ab",
        "ab.",
        "a b",
        "a/b",
        "aあb",
        "abc\n",
        "account",
        "latest",
        "robots.txt",
    ];
    for (const link of valid) assert.equal(validateLink(link), null, link);
    for (const link of invalid) assert.ok(validateLink(link), link);

    for (const link of ["a.._b", "a".repeat(64)]) {
        const web = editor();
        assert.equal(
            (await web.update({ id: "room", link }, 3)).status,
            "saved",
        );
        assert.equal(web.writes[0].link, link);

        const mcp = editor();
        assert.equal(
            (await mcp.mcp({ set_id: "room", link, expected_edit_version: 3 }))
                .result.isError,
            undefined,
        );
        assert.equal(mcp.writes[0].link, link);
    }
    for (const link of ["-ab", "ab_", "ABC", "a".repeat(65), "account"]) {
        const web = editor();
        await web.update({ id: "room", title: "Updated", link }, 3);
        assert.equal(web.writes[0].title, "Updated");
        assert.ok(!("link" in web.writes[0]));

        for (const name of ["create_set", "update_set"]) {
            const mcp = editor();
            assert.equal(
                (
                    await mcp.mcp(
                        { set_id: "room", link, expected_edit_version: 3 },
                        name,
                    )
                ).result.isError,
                true,
            );
            assert.equal(mcp.writes.length, 0);
        }
    }

    const response = await editor().listTools();
    for (const name of ["create_set", "update_set"]) {
        const schema = response.result.tools.find((tool) => tool.name === name)
            .inputSchema.properties.link;
        assert.equal(schema.minLength, 3);
        assert.equal(schema.maxLength, 64);
        assert.equal(schema.pattern, ROOM_LINK_PATTERN);
    }
});

test("editor and MCP write valid restrictions, preserve omissions and reject invalid arrays", async () => {
    const valid = editor();
    assert.equal(
        (await valid.update({ id: "room", disabledFormats: ["typing"] }, 3))
            .status,
        "saved",
    );
    assert.deepEqual(Array.from(valid.writes[0].disabled_formats), ["typing"]);
    assert.ok(
        valid.calls.some((call) =>
            call.startsWith("invalidate-room:room,custom-room"),
        ),
    );
    assert.equal(
        (await valid.update({ id: "room", title: "Unrelated edit" }, 3)).status,
        "saved",
    );
    assert.equal("disabled_formats" in valid.writes[1], false);

    const created = await valid.mcp(
        { disabled_formats: ["multiple_choice"] },
        "create_set",
    );
    assert.equal(created.result.isError, undefined);
    assert.deepEqual(
        Array.from(created.result.structuredContent.set.disabled_formats),
        ["multiple_choice"],
    );

    const updated = await valid.mcp({ set_id: "room", disabled_formats: [] });
    assert.equal(updated.result.isError, undefined);
    assert.deepEqual(
        Array.from(updated.result.structuredContent.set.disabled_formats),
        [],
    );
    const loaded = await valid.mcp(
        { set_identifier: "custom-room" },
        "get_set",
    );
    assert.deepEqual(loaded.result.structuredContent.set.disabled_formats, [
        "typing",
    ]);

    for (const value of [
        null,
        "typing",
        ["flashcard"],
        ["typing", "typing"],
        [null],
    ]) {
        const invalid = editor();
        assert.equal(
            (await invalid.update({ id: "room", disabledFormats: value }, 3))
                .status,
            "error",
        );
        assert.equal(
            (await invalid.mcp({ set_id: "room", disabled_formats: value }))
                .result.isError,
            true,
        );
        assert.equal(invalid.writes.length, 0);
    }
});

test("MCP refuses to create a room without a profile before hashing or writing", async () => {
    const h = editor({ profile: null });
    const response = await h.mcp(
        { visibility: "private", password: "password123" },
        "create_set",
    );
    assert.equal(response.result.isError, true);
    assert.match(
        response.result.content[0].text,
        /https:\/\/ei-typebomb\.com\/sign-up\/profile/,
    );
    assert.equal(h.telemetry[0].properties.$etb_error_code, "PROFILE_REQUIRED");
    assert.ok(!h.calls.includes("hash"));
    assert.equal(h.writes.length, 0);
});

test("MCP tag search forwards only the authenticated identity and binds pagination to weights", async () => {
    const publicRooms = [
        { id: "one", title: "English vocabulary", visibility: "public" },
        { id: "two", title: "English grammar", visibility: "public" },
        { id: "hidden", title: "English private", visibility: "private" },
    ];
    const collections = {
        publicRooms,
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    };
    const h = editor({
        collections,
        searchResult: { ids: ["hidden", "two", "one"] },
    });
    const result = (
        await h.mcp(
            {
                view: "recommended",
                query: " English ",
                tags: { "subject/english": 0.1 },
                limit: 1,
                userId: "forged",
            },
            "list_sets",
        )
    ).result;
    assert.equal(result.isError, undefined);
    assert.deepEqual(h.searches, [
        {
            query: "English",
            userId: "owner",
            tags: { subject: { english: 0.1 } },
        },
    ]);
    assert.equal(result.structuredContent.total, 2);
    assert.equal(result.structuredContent.next_offset, 1);
    assert.equal(result.structuredContent.sets[0].id, "two");
    const token = result.structuredContent.search_token;
    assert.ok(token);
    h.failTagMaster();
    const second = (
        await h.mcp(
            {
                view: "recommended",
                query: "English",
                tags: { "subject/english": 0.1 },
                limit: 1,
                offset: 1,
                search_token: token,
            },
            "list_sets",
        )
    ).result;
    assert.equal(second.structuredContent.sets[0].id, "one");
    assert.equal(h.masterReads(), 1);
    assert.equal(h.searches.length, 1);
    assert.equal(
        (
            await h.mcp(
                {
                    view: "recommended",
                    query: "other",
                    tags: { "subject/english": 0.1 },
                    offset: 1,
                    search_token: token,
                },
                "list_sets",
            )
        ).result.isError,
        true,
    );
    assert.equal(
        (
            await h.mcp(
                {
                    view: "recommended",
                    query: "English",
                    tags: { "subject/english": 0.1 },
                    offset: 1,
                },
                "list_sets",
            )
        ).result.isError,
        true,
    );
    assert.equal(
        (
            await h.mcp(
                {
                    view: "recommended",
                    query: "English",
                    tags: { "subject/english": 0.2 },
                    offset: 1,
                    search_token: token,
                },
                "list_sets",
            )
        ).result.isError,
        true,
    );
    publicRooms[0].visibility = "private";
    const removed = (
        await h.mcp(
            {
                view: "recommended",
                query: "English",
                tags: { "subject/english": 0.1 },
                limit: 1,
                offset: 1,
                search_token: token,
            },
            "list_sets",
        )
    ).result;
    assert.equal(removed.structuredContent.sets.length, 0);
    assert.equal(h.searches.length, 1);

    const guest = editor({ user: null, collections });
    assert.equal(
        (
            await guest.mcp(
                { view: "recommended", query: "English" },
                "list_sets",
            )
        ).unauthorized,
        true,
    );
    assert.equal(guest.searches.length, 0);
});

test("MCP list search validates tags and queries and skips tag ranking for keyword-only views", async () => {
    const room = {
        id: "mine",
        title: "English vocabulary",
        visibility: "private",
        userId: "owner",
    };
    const h = editor({
        collections: {
            publicRooms: [],
            myRooms: [room],
            savedRoomIds: [],
            savedRooms: [],
        },
    });
    const schema = (await h.listTools()).result.tools.find(
        (tool) => tool.name === "list_sets",
    ).inputSchema;
    assert.equal(schema.properties.query.type, "string");
    assert.ok(!schema.required?.includes("query"));
    assert.equal(schema.properties.tags.additionalProperties, false);
    assert.equal(
        schema.properties.tags.properties["subject/english"].description,
        "Is it english?",
    );
    for (const tags of [
        null,
        [],
        { "subject/unknown": 0 },
        { "subject/english": 0.15 },
        { "subject/english": 2 },
    ]) {
        assert.equal(
            (await h.mcp({ view: "recommended", tags }, "list_sets")).result
                .isError,
            true,
        );
    }
    assert.equal(
        (
            await h.mcp(
                { view: "mine", tags: { "subject/english": 1 } },
                "list_sets",
            )
        ).result.isError,
        true,
    );
    for (const query of [123, "x".repeat(1024)]) {
        assert.equal(
            (await h.mcp({ view: "recommended", query }, "list_sets")).result
                .isError,
            true,
        );
    }
    for (const query of ["", "English"]) {
        const result = (await h.mcp({ view: "mine", query }, "list_sets"))
            .result;
        assert.equal(result.isError, undefined);
        assert.equal(result.structuredContent.sets[0].id, "mine");
    }
    assert.equal(h.searches.length, 0);
});

test("MCP public keyword and all-zero tag searches never invoke tag ranking", async () => {
    const publicRooms = [
        { id: "one", title: "English vocabulary", visibility: "public" },
        { id: "two", title: "Mathematics", visibility: "public" },
    ];
    const h = editor({
        collections: {
            publicRooms,
            myRooms: [],
            savedRoomIds: [],
            savedRooms: [],
        },
    });
    const result = (
        await h.mcp({ view: "recommended", query: "English" }, "list_sets")
    ).result;
    assert.equal(result.structuredContent.total, 1);
    assert.equal(result.structuredContent.sets[0].id, "one");
    const zero = (
        await h.mcp(
            { view: "recommended", tags: { "subject/english": 0 } },
            "list_sets",
        )
    ).result;
    assert.equal(zero.structuredContent.total, 2);
    assert.equal(h.searches.length, 0);
});

test("MCP tag-only searches preserve ranking and report quota errors", async () => {
    const publicRooms = [{ id: "one", title: "English", visibility: "public" }];
    const collections = {
        publicRooms,
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    };
    const args = { view: "recommended", tags: { "subject/english": 1 } };
    const h = editor({ collections, searchResult: { ids: ["one"] } });
    const result = (await h.mcp(args, "list_sets")).result;
    assert.equal(result.structuredContent.sets[0].id, "one");
    const limited = editor({ collections, searchResult: { retryAfter: 5 } });
    assert.equal((await limited.mcp(args, "list_sets")).result.isError, true);
    assert.equal(
        limited.telemetry[0].properties.$etb_error_code,
        "SEARCH_RATE_LIMIT",
    );
});

test("MCP empty tags and keyword search remain available without the tag master", async () => {
    const publicRooms = [{ id: "one", title: "English", visibility: "public" }];
    const h = editor({
        masterUnavailable: true,
        collections: {
            publicRooms,
            myRooms: [],
            savedRoomIds: [],
            savedRooms: [],
        },
    });
    const result = (
        await h.mcp(
            { view: "recommended", query: "English", tags: {} },
            "list_sets",
        )
    ).result;
    assert.equal(result.structuredContent.sets[0].id, "one");
    assert.equal(h.masterReads(), 0);
    assert.equal(h.searches.length, 0);
});

test("MCP learning status is opt-in and bound to the authenticated user and returned page", async () => {
    const collections = {
        publicRooms: [
            { id: "one", title: "English", visibility: "public" },
            { id: "two", title: "Math", visibility: "public" },
        ],
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    };
    const h = editor({ collections });
    const schema = (await h.listTools()).result.tools;
    for (const name of ["list_sets", "get_set"]) {
        const property = schema.find((tool) => tool.name === name).inputSchema
            .properties.include_learning_status;
        assert.equal(property.type, "boolean");
        assert.equal(property.default, false);
    }
    for (const flag of [{}, { include_learning_status: false }]) {
        const result = (
            await h.mcp({ view: "recommended", ...flag }, "list_sets")
        ).result;
        assert.equal(result.isError, undefined);
        assert.ok(
            result.structuredContent.sets.every(
                (set) => !("learning_status" in set),
            ),
        );
    }
    assert.equal(h.learningReads.length, 0);
    const result = (
        await h.mcp(
            {
                view: "recommended",
                limit: 1,
                include_learning_status: true,
                user_id: "forged",
            },
            "list_sets",
        )
    ).result;
    assert.equal(result.isError, undefined);
    const set = result.structuredContent.sets[0];
    assert.equal(set.learning_status.average_retention, 0.5);
    assert.deepEqual(h.learningReads, [
        { id: "owner", ids: [set.id], view: "recommended" },
    ]);
    for (const invalid of [null, "true", 1, []]) {
        assert.equal(
            (await h.mcp({ include_learning_status: invalid }, "list_sets"))
                .result.isError,
            true,
        );
        assert.equal(
            (
                await h.mcp(
                    {
                        set_identifier: "custom-room",
                        include_learning_status: invalid,
                    },
                    "get_set",
                )
            ).result.isError,
            true,
        );
    }
    assert.equal(h.learningReads.length, 1);
    assert.equal(h.writes.length, 0);
});

test("MCP get_set preserves ownership and distinguishes unavailable memory from zero progress", async () => {
    const args = {
        set_identifier: "custom-room",
        include_learning_status: true,
    };
    const h = editor();
    const plain = (await h.mcp({ set_identifier: "custom-room" }, "get_set"))
        .result;
    assert.equal(plain.isError, undefined);
    assert.equal("learning_status" in plain.structuredContent.set, false);
    assert.equal(h.learningReads.length, 0);
    const result = (await h.mcp(args, "get_set")).result;
    assert.equal(
        result.structuredContent.set.learning_status.total_items,
        result.structuredContent.set.items.length,
    );
    assert.deepEqual(h.learningReads, [
        {
            id: "owner",
            ids: ["room"],
            view: "mine",
            snapshot: { roomId: "room", items: [] },
        },
    ]);
    const denied = editor({ owner: "another" });
    assert.equal((await denied.mcp(args, "get_set")).result.isError, true);
    assert.equal(denied.learningReads.length, 0);
    const guest = editor({ user: null });
    assert.equal((await guest.mcp(args, "get_set")).unauthorized, true);
    assert.equal(guest.learningReads.length, 0);
    for (const option of [
        { learningUnavailable: true },
        { learningHidden: true },
    ]) {
        const failed = editor(option);
        const response = (await failed.mcp(args, "get_set")).result;
        assert.equal(response.isError, true);
        assert.equal(response.structuredContent, undefined);
    }
});

test("MCP learning admission failures are expected errors and list totals match the returned status", async () => {
    const collections = {
        publicRooms: [
            {
                id: "one",
                title: "English",
                visibility: "public",
                itemCount: 99,
            },
        ],
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    };
    const args = { view: "recommended", include_learning_status: true };
    const h = editor({ collections });
    const result = (await h.mcp(args, "list_sets")).result;
    assert.equal(result.structuredContent.sets[0].item_count, 2);
    const limited = editor({ collections, learningLimited: true });
    assert.equal((await limited.mcp(args, "list_sets")).result.isError, true);
    assert.equal(
        limited.telemetry[0].properties.$etb_error_code,
        "LEARNING_STATUS_RATE_LIMIT",
    );
    assert.equal(limited.writes.length, 0);
});

test("MCP row limits are expected errors with actionable guidance; DB failures remain server errors", async () => {
    const collections = {
        publicRooms: [{ id: "one", title: "English", visibility: "public" }],
        myRooms: [],
        savedRoomIds: [],
        savedRooms: [],
    };
    for (const [name, args, guidance] of [
        [
            "list_sets",
            { view: "recommended", include_learning_status: true },
            /limitを減らして/,
        ],
        [
            "get_set",
            { set_identifier: "custom-room", include_learning_status: true },
            /include_learning_statusをfalse/,
        ],
    ]) {
        const limited = editor({ collections, learningRowLimited: true });
        const response = (await limited.mcp(args, name)).result;
        assert.equal(response.isError, true);
        assert.match(response.content[0].text, guidance);
        assert.equal(
            limited.telemetry[0].properties.$etb_error_code,
            "LEARNING_STATUS_ROW_LIMIT",
        );
        assert.equal(
            limited.telemetry[0].properties.$etb_tool_outcome,
            "expected_error",
        );
        assert.equal(limited.telemetry[0].isError, false);
        const failed = editor({ collections, learningUnavailable: true });
        assert.equal((await failed.mcp(args, name)).result.isError, true);
        assert.equal(
            failed.telemetry[0].properties.$etb_error_code,
            "INTERNAL_ERROR",
        );
        assert.equal(
            failed.telemetry[0].properties.$etb_tool_outcome,
            "server_error",
        );
        assert.equal(failed.telemetry[0].isError, true);
    }
});

test("MCP learning status uses a composite cursor and releases admission on request abort", async () => {
    const user = "user",
        roomA = "room-a",
        roomB = "room-b";
    const rows = Array.from({ length: 500 }, (_, i) => ({
        user_id: user,
        room_id: roomA,
        id: String(i).padStart(3, "0"),
    }));
    const last = { user_id: user, room_id: roomB, id: "000" };
    let stall = false,
        memoryReads = 0;
    const filters = [],
        signals = [];
    const { loadMcpLearningStatuses } = load(
        "lib/mcp/learning-status-server.ts",
        {
            "server-only": {},
            "@/lib/db/server": {
                createAdminClient: async () => ({
                    from(table) {
                        let signal;
                        const query = {
                            select() {
                                return query;
                            },
                            in() {
                                return query;
                            },
                            eq() {
                                return query;
                            },
                            order() {
                                return query;
                            },
                            limit(size) {
                                assert.equal(size, 500);
                                return query;
                            },
                            or(filter) {
                                filters.push(filter);
                                return query;
                            },
                            abortSignal(value) {
                                signal = value;
                                signals.push(value);
                                return query;
                            },
                            async returns() {
                                return {
                                    data: [
                                        { id: roomA, items: [] },
                                        { id: roomB, items: [] },
                                    ],
                                };
                            },
                            then(resolve, reject) {
                                if (stall)
                                    return new Promise((done, fail) => {
                                        if (signal.aborted) fail(signal.reason);
                                        else
                                            signal.addEventListener(
                                                "abort",
                                                () => fail(signal.reason),
                                                { once: true },
                                            );
                                    }).then(resolve, reject);
                                assert.equal(table, "item_memory");
                                return Promise.resolve({
                                    data:
                                        memoryReads++ % 2 === 0 ? rows : [last],
                                }).then(resolve, reject);
                            },
                        };
                        return query;
                    },
                }),
            },
            "@/lib/playground/memory": { toMemoryState: (row) => row },
            "./learning-status": {
                summarizeMcpLearningStatus: (_room, _items, memories) =>
                    memories.size,
            },
            "./authorization-server/store": {
                reserveMcpLearningRead: async () => true,
            },
        },
        { AbortSignal },
    );
    const result = await loadMcpLearningStatuses(user, [roomA, roomB], "mine");
    assert.equal(result.get(roomB), 1);
    assert.deepEqual(filters, [
        "room_id.gt.room-a,and(room_id.eq.room-a,id.gt.499)",
    ]);
    assert.equal(signals.length, 3);
    assert.ok(signals.every((signal) => signal === signals[0]));
    stall = true;
    const controller = new AbortController();
    const pending = loadMcpLearningStatuses(
        user,
        [roomA, roomB],
        "mine",
        undefined,
        controller.signal,
    );
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending);
    stall = false;
    assert.equal(
        (await loadMcpLearningStatuses(user, [roomA, roomB], "mine")).get(
            roomB,
        ),
        1,
    );
});
