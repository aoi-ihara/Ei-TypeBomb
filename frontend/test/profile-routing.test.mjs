import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const owner = "10000000-0000-4000-8000-000000000001";
const otherOwner = "10000000-0000-4000-8000-000000000002";
const noProfileOwner = "10000000-0000-4000-8000-000000000003";
const profiles = [
    { user_id: owner, username: "test_user.name", display_name: "Profile Owner", bio: "Public biography" },
    { user_id: otherOwner, username: "other.user", display_name: "Other Owner", bio: "" },
];
const room = (n, link, title, visibility = "public", user_id = owner) => ({
    id: `20000000-0000-4000-8000-00000000000${n}`,
    link,
    title,
    visibility,
    user_id,
    explanation: "",
    game_duration: 20,
    max_players: 2,
    item_count: 1,
    items: [{ id: "item", type: "typed_recall", prompt: "A word to learn", answer: "answer" }],
    edit_version: 1,
});
const publicRoom = room(1, "study-room", "Public Study Room");
const unlistedRoom = room(2, "link-only", "Unlisted Fixture", "unlisted");
const privateRoom = room(3, "password-room", "Private Fixture", "private");
const rooms = [
    publicRoom,
    unlistedRoom,
    privateRoom,
    room(4, "no-profile", "Legacy Fixture", "public", noProfileOwner),
    room(5, "edit", "Room Named Edit"),
    room(6, "only-other", "Other User Fixture", "public", otherOwner),
];

const requestLog = [];
let db;
let next;
let testWorkspace;
let nextOutput = "";
let origin;
let ownerCookie;
let otherCookie;
let playCookie;
let privatePlayCookie;
let authTokens;

function sendJson(response, body, status = 200) {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
}

function serveDatabase(request, response) {
    const { pathname, searchParams } = new URL(request.url, "http://127.0.0.1");
    const key = request.headers.apikey;
    const authorization = request.headers.authorization;
    requestLog.push({ pathname, params: searchParams, key, authorization });

    if (pathname === "/auth/v1/user") {
        const id = authTokens.get(authorization);
        return id
            ? sendJson(response, { id, aud: "authenticated", role: "authenticated", user_metadata: {}, app_metadata: {} })
            : sendJson(response, { message: "Missing session" }, 401);
    }

    if (pathname === "/rest/v1/rpc/get_ei_typebomb_public_rooms") {
        return sendJson(response, rooms.filter((row) => row.visibility === "public"));
    }

    let rows;
    if (pathname === "/rest/v1/ei_typebomb_user_profiles" && key === "fixture-anon") {
        rows = profiles;
    } else if (pathname === "/rest/v1/ei_typebomb_rooms" && key === "fixture-service") {
        rows = rooms;
    } else {
        return sendJson(response, { message: "Unexpected query or API role" }, 403);
    }

    for (const [column, value] of searchParams) {
        if (value.startsWith("eq.")) rows = rows.filter((row) => row[column] === value.slice(3));
        if (value.startsWith("in.(")) {
            const ids = value.slice(4, -1).split(",");
            rows = rows.filter((row) => ids.includes(row[column]));
        }
    }
    const columns = searchParams.get("select").split(",");
    const selected = rows.map((row) => Object.fromEntries(columns.map((key) => [key, row[key]])));
    if (request.headers.accept?.includes("vnd.pgrst.object")) {
        return selected.length === 1
            ? sendJson(response, selected[0])
            : sendJson(response, { code: "PGRST116", details: "The result contains 0 rows" }, 406);
    }
    sendJson(response, selected);
}

async function copyTestApp() {
    const frontend = fileURLToPath(new URL("../", import.meta.url));
    testWorkspace = await mkdtemp(join(tmpdir(), "etb-profile-routes-"));
    const app = join(testWorkspace, "frontend");
    await mkdir(app);
    const entries = [
        "app", "components", "docs", "lib", "pages", "public", "type",
        "instrumentation-client.ts", "instrumentation.ts", "next.config.ts",
        "package.json", "postcss.config.mjs", "proxy.ts", "tsconfig.json",
    ];
    await Promise.all([
        ...entries.map((entry) => cp(join(frontend, entry), join(app, entry), { recursive: true })),
        cp(join(frontend, "../backend/shared"), join(testWorkspace, "backend/shared"), { recursive: true }),
        symlink(join(frontend, "node_modules"), join(app, "node_modules"), "dir"),
    ]);
    return app;
}

before(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
    const keyId = "fixture-room-key";
    const roomToken = (id) => new SignJWT({ id, role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: keyId })
        .setIssuer("ei-typebomb")
        .setAudience("authenticated")
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(privateKey);
    playCookie = "jwt_token=" + await roomToken(publicRoom.id);
    privatePlayCookie = "jwt_token=" + await roomToken(privateRoom.id);

    authTokens = new Map();
    async function sessionCookie(userId) {
        const token = await new SignJWT({ role: "authenticated" })
            .setProtectedHeader({ alg: "HS256" })
            .setSubject(userId)
            .setAudience("authenticated")
            .setExpirationTime("1h")
            .sign(new Uint8Array(32));
        authTokens.set("Bearer " + token, userId);
        const stored = Buffer.from(JSON.stringify({
            access_token: token,
            refresh_token: "fixture",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: userId },
        })).toString("base64url");
        return "sb-127-auth-token=base64-" + stored;
    }
    ownerCookie = await sessionCookie(owner);
    otherCookie = await sessionCookie(otherOwner);

    db = createServer(serveDatabase).listen(0, "127.0.0.1");
    await once(db, "listening");
    const app = await copyTestApp();
    const fontFixture = join(testWorkspace, "fonts.cjs");
    await writeFile(fontFixture, `module.exports = new Proxy({}, {
        get: () => '@font-face { font-family: Fixture; src: url(https://example.invalid/fixture.woff2); }'
    });`);
    next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "0"], {
        cwd: app,
        env: {
            ...process.env,
            ETB_BASE_URL: "https://etb.test",
            NEXT_TELEMETRY_DISABLED: "1",
            NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fontFixture,
            NEXT_PUBLIC_BETA_ENVIRONMENT: "false",
            NEXT_PUBLIC_JOIN_LINK: "https://etb.test",
            NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${db.address().port}`,
            NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon",
            SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
            UPSTASH_REDIS_REST_URL: "",
            UPSTASH_REDIS_REST_TOKEN: "",
            JWT_KEY_ID: keyId,
            JWT_PUBLIC_KEY: JSON.stringify(await exportJWK(publicKey)),
        },
    });
    for (const stream of [next.stdout, next.stderr]) stream.on("data", (chunk) => { nextOutput += chunk; });
    for (let attempt = 0; attempt < 200; attempt++) {
        origin = nextOutput.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
        if (origin && nextOutput.includes("Ready")) return;
        if (next.exitCode !== null) break;
        await delay(100);
    }
    throw new Error("Next.js failed to start\n" + nextOutput);
}, { timeout: 30_000 });

after(async () => {
    if (next && next.exitCode === null) {
        const exited = once(next, "exit");
        next.kill();
        await exited;
    }
    if (db) await new Promise((resolve) => db.close(resolve));
    if (testWorkspace) await rm(testWorkspace, { recursive: true, force: true });
});

async function get(path, cookie) {
    const response = await fetch(origin + path, {
        redirect: "manual",
        headers: cookie ? { cookie } : {},
        signal: AbortSignal.timeout(45_000),
    }).catch((cause) => { throw new Error(nextOutput, { cause }); });
    const body = await response.text();
    assert.ok(response.status < 500, nextOutput);
    return { status: response.status, location: response.headers.get("location"), body };
}

test("a guest sees the profile and exclusively its public rooms", async () => {
    const { status, body } = await get("/@test_user.name");
    assert.equal(status, 200);
    for (const text of ["Profile Owner", "@test_user.name", "Public biography", "Public Study Room"]) {
        assert.ok(body.includes(text), text);
    }
    assert.match(body, /href="\/@test_user\.name\/study-room"/);
    assert.doesNotMatch(body, /Unlisted Fixture|Private Fixture|Other User Fixture|Legacy Fixture/);
    const profileQueries = requestLog.filter(({ pathname }) => pathname.endsWith("_user_profiles"));
    assert.equal(profileQueries.length, 1, "metadata and page share the profile lookup");
    assert.equal(profileQueries[0].authorization, "Bearer fixture-anon");
    assert.ok(requestLog.some(({ params }) => params.get("visibility") === "eq.public" && params.get("user_id") === "eq." + owner));
    assert.equal((await get("/%40test_user.name")).status, 200);
    for (const handle of ["missing.user", "Test_user.name", "_invalid", "ab"]) {
        assert.equal((await get("/@" + handle)).status, 404);
    }
});

test("rooms validate the owner and allow a slug that matches an existing subroute", async () => {
    const { status, body } = await get("/@test_user.name/study-room");
    assert.equal(status, 200);
    assert.match(body, /href="\/@test_user\.name"[^>]*>Profile Owner/);
    assert.match(body, /data-sidebar-navigation/);
    assert.match(body, /rel="canonical" href="https:\/\/etb\.test\/@test_user\.name\/study-room"/);
    assert.equal((await get("/@other.user/study-room")).status, 404);
    assert.equal((await get("/@test_user.name/no-profile")).status, 404);
    assert.equal((await get("/@test_user.name/missing-room")).status, 404);
    assert.equal((await get("/missing-room")).status, 404);
    assert.match((await get("/@test_user.name/edit")).body, /Room Named Edit/);
    assert.equal((await get("/sign-in")).status, 200);
    assert.equal((await get("/account")).location, "/sign-in");
    assert.match((await get("/latest")).body, /href="\/@test_user\.name\/study-room"/);
    const signedInFeed = await get("/latest", ownerCookie);
    assert.equal(signedInFeed.status, 200);
    assert.match(signedInFeed.body, /href="\/@test_user\.name\/study-room"/);
});

test("legacy links follow profile renames and preserve query values and UUID aliases", async () => {
    const path = "/@test_user.name/study-room?key=a+b&key=c&empty=";
    for (const link of ["/study-room", "/" + publicRoom.id]) {
        const response = await get(link + "?key=a+b&key=c&empty=");
        assert.equal(response.status, 307);
        assert.equal(response.location, path);
    }
    assert.equal((await get("/no-profile?key=a")).status, 200);

    const internal = await get("/~profiles/test_user.name/study-room?key=1");
    assert.equal(internal.status, 307);
    assert.equal(internal.location, "/@test_user.name/study-room?key=1");
    for (const target of [internal.location, "/%40test_user.name/study-room?key=1"]) {
        const mapped = await get(target);
        assert.equal(mapped.status, 200);
        assert.equal(mapped.location, null);
    }

    profiles[0].username = "renamed.user";
    try {
        assert.equal((await get("/study-room")).location, "/@renamed.user/study-room");
        assert.equal((await get("/@test_user.name/study-room")).status, 404);
    } finally {
        profiles[0].username = "test_user.name";
    }
});

test("a private legacy URL shows the existing gate before revealing a canonical URL", async () => {
    const gate = await get("/password-room?key=1");
    assert.equal(gate.status, 200);
    assert.equal(gate.location, null);
    assert.match(gate.body, /data-room-password-gate/);
    assert.doesNotMatch(gate.body, /@test_user\.name|Private Fixture/);
    assert.match((await get("/@test_user.name/password-room")).body, /data-room-password-gate/);
    assert.equal((await get("/@other.user/password-room")).status, 404);
    assert.equal((await get("/password-room?key=1", privatePlayCookie)).location, "/@test_user.name/password-room?key=1");
    assert.match((await get("/@test_user.name/password-room", privatePlayCookie)).body, /Private Fixture/);
    assert.match((await get("/@test_user.name/link-only")).body, /Unlisted Fixture/);
});

test("edit and play subroutes enforce their existing authorization and preserve queries", async () => {
    assert.equal((await get("/study-room/edit")).location, "/sign-in");
    assert.equal((await get("/@test_user.name/study-room/edit", otherCookie)).status, 404);
    assert.equal((await get("/@other.user/study-room/edit", ownerCookie)).status, 404);
    assert.equal((await get("/study-room/edit?view=cards", ownerCookie)).location, "/@test_user.name/study-room/edit?view=cards");
    const editor = await get("/@test_user.name/study-room/edit", ownerCookie);
    assert.equal(editor.status, 200);
    assert.match(editor.body, /data-room-editor/);
    assert.doesNotMatch(editor.body, /data-sidebar-navigation/);
    assert.equal((await get("/%40test_user.name/study-room/edit", ownerCookie)).status, 200);

    assert.equal((await get("/password-room/offline?source=test")).location, "/password-room?source=test");
    assert.equal((await get("/missing-room/offline?source=test")).location, "/missing-room?source=test");
    for (const mode of ["offline", "online"]) {
        const query = "?answerMode=typing&source=test";
        const target = "/@test_user.name/study-room/" + mode + query;
        assert.equal((await get("/study-room/" + mode + query, playCookie)).location, target);
        const game = await get(target, playCookie);
        assert.equal(game.status, 200);
        assert.doesNotMatch(game.body, /data-sidebar-navigation/);
        assert.equal((await get(target.replace("/@", "/%40"), playCookie)).status, 200);
        assert.equal((await get("/@other.user/study-room/" + mode, playCookie)).status, 404);
        assert.equal((await get(target, privatePlayCookie)).location, "/@test_user.name/study-room" + query);
    }
});
