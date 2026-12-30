import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
    cp,
    mkdir,
    mkdtemp,
    rm,
    stat,
    symlink,
    writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { chromium, devices, expect } from "@playwright/test";
import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from "jose";

const owner = "10000000-0000-4000-8000-000000000001";
const ownerSession = "10000000-0000-4000-8000-000000000004";
const otherOwner = "10000000-0000-4000-8000-000000000002";
const noProfileOwner = "10000000-0000-4000-8000-000000000003";
const profiles = [
    {
        user_id: owner,
        username: "test_user.name",
        display_name: "Profile Owner",
        bio: "Public biography",
    },
    {
        user_id: otherOwner,
        username: "other.user",
        display_name: "Other Owner",
        bio: "",
    },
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
    disabled_formats: [],
    item_count: 1,
    items: [
        {
            id: "item",
            type: "typed_recall",
            prompt: "A word to learn",
            answer: "answer",
        },
    ],
    edit_version: 1,
});
const publicRoom = room(1, "study-room", "Public Study Room");
const unlistedRoom = room(2, "link-only", "Unlisted Fixture", "unlisted");
const privateRoom = room(3, "password-room", "Private Fixture", "private");
privateRoom.has_password = true;
privateRoom.auth_version = 1;
const rooms = [
    publicRoom,
    unlistedRoom,
    privateRoom,
    room(4, "no-profile", "Legacy Fixture", "public", noProfileOwner),
    room(5, "edit", "Room Named Edit"),
    room(6, "only-other", "Other User Fixture", "public", otherOwner),
    room(7, "offline", "Room Named Offline"),
    room(8, "online", "Room Named Online"),
    room(
        9,
        "legacy%40link",
        "Room With A Literal Percent",
        "public",
        noProfileOwner,
    ),
];

const profileTablePath = "/rest/v1/user_profiles";
const requestLog = [];
const production = process.env.ETB_PROFILE_ROUTING_PRODUCTION === "1";
const compilerCache =
    production && process.env.CI
        ? process.env.ETB_PROFILE_ROUTING_CACHE_DIR
        : undefined;
let db;
let next;
let testWorkspace;
let nextOutput = "";
let origin;
let ownerCookie;
let otherCookie;
let playCookie;
let privatePlayCookie;
let privateOwnerPlayCookie;
let legacyPrivatePlayCookie;
let unlistedPlayCookie;
let authTokens;
let beforeRoomPatch;
const bookmarks = new Map();

function sendJson(response, body, status = 200) {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
}

async function serveDatabase(request, response) {
    const { pathname, searchParams } = new URL(request.url, "http://127.0.0.1");
    const key = request.headers.apikey;
    const authorization = request.headers.authorization;
    requestLog.push({ pathname, params: searchParams, key, authorization });

    if (pathname === "/batch/" || pathname === "/flags/") {
        return sendJson(response, {});
    }

    if (pathname === "/auth/v1/user") {
        const id = authTokens.get(authorization);
        return id
            ? sendJson(response, {
                  id,
                  aud: "authenticated",
                  role: "authenticated",
                  user_metadata: {},
                  app_metadata: {},
              })
            : sendJson(response, { message: "Missing session" }, 401);
    }

    if (pathname === "/rest/v1/rpc/get_ei_typebomb_public_rooms") {
        return sendJson(
            response,
            rooms.filter((row) => row.visibility === "public"),
        );
    }
    if (key === "fixture-service" && pathname === "/rest/v1/saved_rooms") {
        const userId = searchParams.get("user_id")?.slice(3);
        return sendJson(
            response,
            [...(bookmarks.get(userId) ?? [])].map((room_id) => ({ room_id })),
        );
    }
    if (
        key === "fixture-service" &&
        pathname === "/rest/v1/rpc/toggle_ei_typebomb_saved_room"
    ) {
        let body = "";
        for await (const chunk of request) body += chunk;
        const { p_user_id: userId, p_room_id: roomId } = JSON.parse(body);
        const saved = bookmarks.get(userId) ?? new Set();
        if (!saved.delete(roomId)) saved.add(roomId);
        bookmarks.set(userId, saved);
        return sendJson(response, saved.has(roomId));
    }
    if (
        key === "fixture-service" &&
        pathname === "/rest/v1/rpc/record_ei_typebomb_room_play"
    ) {
        return sendJson(response, null);
    }
    if (
        key === "fixture-service" &&
        pathname === "/rest/v1/rpc/read_room_access"
    ) {
        let body = "";
        for await (const chunk of request) body += chunk;
        const { p_room_id } = JSON.parse(body);
        const row = rooms.find(({ id }) => id === p_room_id);
        return sendJson(
            response,
            row
                ? [
                      {
                          visibility: row.visibility,
                          user_id: row.user_id,
                          has_password: row.has_password ?? false,
                          auth_version: row.auth_version ?? 1,
                          edit_version: row.edit_version,
                      },
                  ]
                : [],
        );
    }
    if (key === "fixture-service" && pathname === "/rest/v1/rpc/write_room") {
        let body = "";
        for await (const chunk of request) body += chunk;
        const { p_room_id, p_user_id, p_expected_version, p_patch } =
            JSON.parse(body);
        const row = rooms.find(
            ({ id, user_id }) => id === p_room_id && user_id === p_user_id,
        );
        if (!row || row.edit_version !== p_expected_version)
            return sendJson(response, null);
        if (
            p_patch.link &&
            rooms.some((other) => other !== row && other.link === p_patch.link)
        ) {
            return sendJson(
                response,
                { code: "23505", message: "Link already in use" },
                409,
            );
        }
        await beforeRoomPatch?.(p_patch);
        if (
            (p_patch.visibility && p_patch.visibility !== row.visibility) ||
            Object.hasOwn(p_patch, "password")
        ) {
            row.auth_version = (row.auth_version ?? 1) + 1;
        }
        if (Object.hasOwn(p_patch, "password"))
            row.has_password = !!p_patch.password;
        const { password: _password, ...publicPatch } = p_patch;
        Object.assign(row, publicPatch, { edit_version: row.edit_version + 1 });
        return sendJson(response, row);
    }
    if (pathname === "/rest/v1/ai_usage" && key === "fixture-service") {
        return sendJson(response, []);
    }

    let rows;
    if (pathname === profileTablePath && key === "fixture-anon") {
        rows = profiles;
    } else if (pathname === "/rest/v1/rooms" && key === "fixture-service") {
        rows = rooms;
    } else {
        return sendJson(
            response,
            { message: "Unexpected query or API role for " + pathname },
            403,
        );
    }

    for (const [column, value] of searchParams) {
        if (value.startsWith("eq."))
            rows = rows.filter((row) => String(row[column]) === value.slice(3));
        if (value.startsWith("in.(")) {
            const ids = value.slice(4, -1).split(",");
            rows = rows.filter((row) => ids.includes(row[column]));
        }
    }
    if (pathname === profileTablePath && request.method === "PATCH") {
        const userId = authTokens.get(authorization);
        if (!userId || searchParams.get("user_id") !== "eq." + userId) {
            return sendJson(
                response,
                { message: "Profile ownership required" },
                403,
            );
        }
        let body = "";
        for await (const chunk of request) body += chunk;
        const patch = JSON.parse(body);
        if (
            patch.username &&
            profiles.some(
                (profile) =>
                    profile.user_id !== userId &&
                    profile.username === patch.username,
            )
        ) {
            return sendJson(
                response,
                { code: "23505", message: "Username already in use" },
                409,
            );
        }
        for (const row of rows) Object.assign(row, patch);
    }
    const columns = searchParams.get("select").split(",");
    const selected = rows.map((row) =>
        Object.fromEntries(
            columns.map((key) =>
                key === "items:room_item_data"
                    ? ["items", row.items]
                    : [key, row[key]],
            ),
        ),
    );
    if (request.headers.accept?.includes("vnd.pgrst.object")) {
        return selected.length === 1
            ? sendJson(response, selected[0])
            : sendJson(
                  response,
                  { code: "PGRST116", details: "The result contains 0 rows" },
                  406,
              );
    }
    sendJson(response, selected);
}

async function copyTestApp() {
    const frontend = fileURLToPath(new URL("../", import.meta.url));
    // Keep absolute source paths stable across hosted CI runners for compiler cache reuse.
    if (compilerCache) {
        const workspace = join(tmpdir(), "etb-profile-routes-ci");
        await mkdir(workspace);
        testWorkspace = workspace;
    } else {
        testWorkspace = await mkdtemp(join(tmpdir(), "etb-profile-routes-"));
    }
    const app = join(testWorkspace, "frontend");
    await mkdir(app);
    const entries = [
        "app",
        "components",
        "docs",
        "lib",
        "pages",
        "public",
        "type",
        "instrumentation-client.ts",
        "instrumentation.ts",
        "next.config.ts",
        "package.json",
        "postcss.config.mjs",
        "proxy.ts",
        "tsconfig.json",
    ];
    await Promise.all([
        ...entries.map((entry) =>
            cp(join(frontend, entry), join(app, entry), { recursive: true }),
        ),
        cp(
            join(frontend, "../backend/shared"),
            join(testWorkspace, "backend/shared"),
            { recursive: true },
        ),
        // Turbopack requires dependencies to resolve inside its workspace.
        production
            ? cp(join(frontend, "node_modules"), join(app, "node_modules"), {
                  recursive: true,
                  verbatimSymlinks: true,
              })
            : symlink(
                  join(frontend, "node_modules"),
                  join(app, "node_modules"),
                  "dir",
              ),
    ]);
    if (compilerCache && (await directoryExists(compilerCache))) {
        const target = join(app, ".next/cache/turbopack");
        await mkdir(target, { recursive: true });
        await cp(compilerCache, target, { recursive: true });
    }
    return app;
}

async function directoryExists(path) {
    try {
        return (await stat(path)).isDirectory();
    } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
    }
}

before(
    async () => {
        const { publicKey, privateKey } = await generateKeyPair("ES256", {
            extractable: true,
        });
        const keyId = "fixture-room-key";
        const roomToken = (id, claims = {}) =>
            new SignJWT({ ...claims, id, role: "authenticated" })
                .setProtectedHeader({ alg: "ES256", kid: keyId })
                .setIssuer("ei-typebomb")
                .setAudience("authenticated")
                .setIssuedAt()
                .setExpirationTime("1h")
                .sign(privateKey);
        playCookie = "jwt_token=" + (await roomToken(publicRoom.id));
        legacyPrivatePlayCookie =
            "jwt_token=" + (await roomToken(privateRoom.id));
        privatePlayCookie =
            "jwt_token=" +
            (await roomToken(privateRoom.id, {
                room_access: "password",
                room_auth_version: 1,
            }));
        privateOwnerPlayCookie =
            "jwt_token=" +
            (await roomToken(privateRoom.id, {
                room_owner_id: owner,
                room_owner_session_id: ownerSession,
                room_auth_version: 2,
            }));
        unlistedPlayCookie = "jwt_token=" + (await roomToken(unlistedRoom.id));

        authTokens = new Map();
        async function sessionCookie(userId) {
            const token = await new SignJWT({
                role: "authenticated",
                session_id: userId === owner ? ownerSession : otherOwner,
            })
                .setProtectedHeader({ alg: "HS256" })
                .setSubject(userId)
                .setAudience("authenticated")
                .setExpirationTime("1h")
                .sign(new Uint8Array(32));
            authTokens.set("Bearer " + token, userId);
            const stored = Buffer.from(
                JSON.stringify({
                    access_token: token,
                    refresh_token: "fixture",
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    user: { id: userId },
                }),
            ).toString("base64url");
            return "sb-127-auth-token=base64-" + stored;
        }
        ownerCookie = await sessionCookie(owner);
        otherCookie = await sessionCookie(otherOwner);

        db = createServer(serveDatabase).listen(0, "127.0.0.1");
        await once(db, "listening");
        const app = await copyTestApp();
        const fontFixture = join(testWorkspace, "fonts.cjs");
        const fonts = [
            ["LINE+Seed+JP", "400;700;800"],
            ["JetBrains+Mono", "400;700"],
            ["Noto+Serif", "100..900"],
            ["Noto+Serif+JP", "200..900"],
        ];
        const fontResponses = Object.fromEntries(
            fonts.map(([family, weights]) => [
                `https://fonts.googleapis.com/css2?family=${family}:wght@${weights}&display=swap`,
                `@font-face { font-family: '${family.replaceAll("+", " ")}'; src: local('Arial'); }`,
            ]),
        );
        await writeFile(
            fontFixture,
            "module.exports = " + JSON.stringify(fontResponses),
        );
        const nextOptions = {
            cwd: app,
            env: {
                ...process.env,
                ETB_PUBLIC_URL: "https://etb.test",
                NEXT_TELEMETRY_DISABLED: "1",
                NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fontFixture,
                NEXT_PUBLIC_BETA_ENVIRONMENT: "false",
                NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE: "fixture-token",
                NEXT_PUBLIC_ETB_API_POSTHOG_URL: `http://127.0.0.1:${db.address().port}`,
                ETB_GAME_CONFIG: "",
                NEXT_PUBLIC_ETB_API_SUPABASE_URL: `http://127.0.0.1:${db.address().port}`,
                NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE: "fixture-anon",
                ETB_API_SUPABASE_SECRET: "fixture-service",
                ETB_API_UPSTASH_URL: "",
                ETB_API_UPSTASH_SECRET: "",
                JWT_KEY_ID: keyId,
                ETB_GAME_JWT_PUBLIC: JSON.stringify(await exportJWK(publicKey)),
                ETB_GAME_JWT_PRIVATE: await exportPKCS8(privateKey),
            },
        };
        function runNext(args) {
            const child = spawn(
                process.execPath,
                ["node_modules/next/dist/bin/next", ...args],
                nextOptions,
            );
            for (const stream of [child.stdout, child.stderr])
                stream.on("data", (chunk) => {
                    nextOutput += chunk;
                });
            return child;
        }
        if (production) {
            next = runNext(["build"]);
            const [code] = await once(next, "close");
            assert.equal(code, 0, nextOutput);
            // Cache compiler data only, never prerendered pages or runtime fetch data.
            const source = join(app, ".next/cache/turbopack");
            if (compilerCache && (await directoryExists(source))) {
                await mkdir(compilerCache, { recursive: true });
                await cp(source, compilerCache, { recursive: true });
            }
        }
        next = runNext([
            ...(production ? ["start"] : ["dev", "--webpack"]),
            "--hostname",
            "127.0.0.1",
            "--port",
            "0",
        ]);
        for (let attempt = 0; attempt < 200; attempt++) {
            origin = nextOutput.match(
                /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/,
            )?.[1];
            if (origin && nextOutput.includes("Ready")) return;
            if (next.exitCode !== null) break;
            await delay(100);
        }
        throw new Error("Next.js failed to start\n" + nextOutput);
    },
    { timeout: production ? 240_000 : 30_000 },
);

after(async () => {
    if (next && next.exitCode === null) {
        const exited = once(next, "exit");
        next.kill();
        await exited;
    }
    if (db) await new Promise((resolve) => db.close(resolve));
    if (testWorkspace)
        await rm(testWorkspace, { recursive: true, force: true });
});

async function get(path, cookie) {
    const response = await fetch(origin + path, {
        redirect: "manual",
        headers: cookie ? { cookie } : {},
        signal: AbortSignal.timeout(45_000),
    }).catch((cause) => {
        throw new Error(nextOutput, { cause });
    });
    const body = await response.text();
    assert.ok(response.status < 500, nextOutput);
    return {
        status: response.status,
        location: response.headers.get("location"),
        headers: response.headers,
        body,
    };
}

function assertChrome(body, { sidebar }) {
    const html = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
    assert.equal(
        (html.match(/<header\b[^>]*data-navigation-header/g) ?? []).length,
        1,
    );
    assert.equal(
        (html.match(/<nav\b[^>]*data-sidebar-navigation/g) ?? []).length,
        Number(sidebar),
    );
}

test("a guest sees the profile and exclusively its public rooms", async () => {
    const requestStart = requestLog.length;
    const { status, body } = await get("/@test_user.name");
    assert.equal(status, 200);
    for (const text of [
        "Profile Owner",
        "@test_user.name",
        "Public biography",
        "Public Study Room",
    ]) {
        assert.ok(body.includes(text), text);
    }
    assert.match(body, /href="\/@test_user\.name\/study-room"/);
    assert.doesNotMatch(
        body,
        /Unlisted Fixture|Private Fixture|Other User Fixture|Legacy Fixture/,
    );
    assertChrome(body, { sidebar: true });
    const profileQueries = requestLog
        .slice(requestStart)
        .filter(
            ({ pathname, params }) =>
                pathname === profileTablePath &&
                params.get("username") === "eq.test_user.name",
        );
    assert.equal(
        profileQueries.length,
        1,
        "metadata and page share the profile lookup",
    );
    assert.equal(profileQueries[0].authorization, "Bearer fixture-anon");
    assert.ok(
        requestLog.some(
            ({ params }) =>
                params.get("visibility") === "eq.public" &&
                params.get("user_id") === "eq." + owner,
        ),
    );
    const encoded = await get("/%40test_user.name");
    assert.equal(encoded.status, 200);
    assert.match(encoded.body, /<h1\b[^>]*>Profile Owner<\/h1>/);
    assertChrome(encoded.body, { sidebar: true });
    for (const handle of ["missing.user", "Test_user.name", "_invalid", "ab"]) {
        assert.equal((await get("/@" + handle)).status, 404);
    }
});

test("rooms validate the owner and allow a slug that matches an existing subroute", async () => {
    const { status, body } = await get("/@test_user.name/study-room");
    assert.equal(status, 200);
    assert.match(
        body,
        /href="\/@test_user\.name"[^>]*><div[^>]*>@(?:<!-- -->)?test_user\.name<\/div>/,
    );
    assert.match(body, /data-sidebar-navigation/);
    assertChrome(body, { sidebar: true });
    assert.match(
        body,
        /rel="canonical" href="https:\/\/etb\.test\/@test_user\.name\/study-room"/,
    );
    assert.match(body, />https:\/\/etb\.test\/@test_user\.name\/study-room</);
    for (const handle of ["other.user", "missing.user"]) {
        const wrongOwner = await get(
            "/@" + handle + "/study-room?key=a+b&key=c&empty=",
        );
        assert.equal(wrongOwner.status, 307);
        assert.equal(
            wrongOwner.location,
            "/@test_user.name/study-room?key=a+b&key=c&empty=",
        );
    }
    assert.equal((await get("/@other.user/link-only")).status, 404);
    assert.equal(
        (await get("/@other.user/link-only", ownerCookie)).status,
        404,
    );
    assert.equal((await get("/@test_user.name/no-profile")).status, 404);
    assert.equal((await get("/@test_user.name/missing-room")).status, 404);
    assert.equal((await get("/missing-room")).status, 404);
    for (const [slug, title] of [
        ["edit", "Edit"],
        ["offline", "Offline"],
        ["online", "Online"],
    ]) {
        for (const prefix of ["/@", "/%40"]) {
            const match = await get(prefix + "test_user.name/" + slug);
            assert.equal(match.status, 200);
            assert.match(match.body, new RegExp("Room Named " + title));
            assertChrome(match.body, { sidebar: true });
        }
    }
    assert.equal((await get("/sign-in")).status, 200);
    assert.equal((await get("/account")).location, "/sign-in");
    const guestFeed = await get("/latest");
    assert.match(guestFeed.body, /href="\/@test_user\.name\/study-room"/);
    assertChrome(guestFeed.body, { sidebar: true });
    assert.doesNotMatch(guestFeed.body, /href="\/mine"/);
    const signedInFeed = await get("/latest", ownerCookie);
    assert.equal(signedInFeed.status, 200);
    assert.match(signedInFeed.body, /href="\/@test_user\.name\/study-room"/);
    assertChrome(signedInFeed.body, { sidebar: true });
    // The shared layout is identity-neutral on the server. The personalized
    // page reconciles its viewer snapshot after hydration (tested below).
    assert.doesNotMatch(signedInFeed.body, /href="\/mine"/);
    if (production) {
        assert.match(guestFeed.headers.get("cache-control"), /s-maxage=3600/);
        assert.match(signedInFeed.headers.get("cache-control"), /no-store/);
        assert.match(
            (await get("/latest")).headers.get("x-nextjs-cache"),
            /HIT/,
        );
    }
});

test(
    "the sidebar opens a standalone feedback page",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage({
                viewport: { width: 320, height: 760 },
                // PostHog filters events from the default HeadlessChrome user agent.
                userAgent: devices["Desktop Chrome"].userAgent,
            });
            await page.route("**/ingest/**", (route) =>
                route.fulfill({ json: {} }),
            );
            // The SDK uses the local fixture host, not the production proxy.
            await page.route(
                (url) =>
                    url.origin === `http://127.0.0.1:${db.address().port}` &&
                    /^\/(?:flags|batch|e|i\/v0\/e|decide|static|array)(?:\/|$)/.test(
                        url.pathname,
                    ),
                (route) => route.fulfill({ json: {} }),
            );
            // Make the initial local capture rejection deterministic.
            await page.addInitScript(() => {
                Object.defineProperty(navigator, "webdriver", {
                    configurable: true,
                    value: true,
                });
            });
            await page.goto(origin + "/latest");
            await page
                .getByRole("navigation", { name: "ページナビゲーション" })
                .getByRole("link", { name: "フィードバック" })
                .click();
            await expect(page).toHaveURL(origin + "/feedback");
            await expect(
                page.getByRole("heading", { name: "フィードバック" }),
            ).toBeVisible();
            await expect(page.locator("[data-sidebar-navigation]")).toHaveCount(
                0,
            );
            await expect(page.getByRole("dialog")).toHaveCount(0);

            const feedback = page.getByRole("textbox", {
                name: "フィードバック",
            });
            const submit = page.getByRole("button", {
                name: "送信",
                exact: true,
            });
            await expect(submit).toBeDisabled();
            await feedback.fill("   ");
            await expect(submit).toBeDisabled();
            const draft = "  テスト用のフィードバック  ";
            await feedback.fill(draft);
            await submit.click();

            const error = page
                .getByRole("alert")
                .filter({ hasText: "フィードバックを送信できませんでした。" });
            await expect(error).toBeVisible();
            await expect(feedback).toHaveValue(draft);
            await expect(submit).toBeEnabled();
            await expect(page.getByRole("status")).toHaveCount(0);

            if (production) {
                // The SDK also checks client hints and the automation flag for bot detection.
                await page.evaluate(() => {
                    Object.defineProperties(navigator, {
                        userAgentData: {
                            value: { brands: [{ brand: "Chromium" }] },
                        },
                        webdriver: { value: false },
                    });
                });
                await submit.click();
                await expect(page.getByRole("status")).toHaveText(
                    "フィードバックありがとうございます。",
                );
                await expect(feedback).toHaveCount(0);
                await page.getByRole("link", { name: "ホームに戻る" }).click();
                await expect(page).toHaveURL(origin + "/");
            } else {
                await submit.click();
                await expect(error).toBeVisible();
                await expect(feedback).toHaveValue(draft);
                await expect(page.getByRole("status")).toHaveCount(0);
            }

            await page.goto(origin + "/feedback");
            await expect(feedback).toHaveValue("");
            // The standalone feedback form no longer has a cancel button.
            await page.getByRole("link", { name: /ETB/ }).click();
            await expect(page).toHaveURL(origin + "/");
        } finally {
            await browser.close();
        }
    },
);

test(
    "signed-in profile navigation, search, edit and bookmarks follow room ownership",
    { timeout: 90_000 },
    async () => {
        const expectProfile = expect.configure({ timeout: 15_000 });
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage({
                viewport: { width: 320, height: 760 },
            });
            const separator = ownerCookie.indexOf("=");
            await page.context().addCookies([
                {
                    name: ownerCookie.slice(0, separator),
                    value: ownerCookie.slice(separator + 1),
                    url: origin,
                },
            ]);
            await page.goto(origin + "/latest");
            const sidebar = page.locator("[data-sidebar-navigation]");
            await expectProfile(sidebar).toHaveCount(1);
            const ownProfile = sidebar.getByRole("link", {
                name: "プロフィール",
            });
            await expectProfile(ownProfile).toHaveAttribute(
                "href",
                "/@test_user.name",
            );
            await expectProfile(
                sidebar.locator('a[href="/saved"]'),
            ).toBeVisible();
            const original = await sidebar.elementHandle();
            if (!original) throw new Error("Missing sidebar");
            // Keep both navigation targets in view so clicking them does not scroll the sidebar.
            await ownProfile.evaluate((element) =>
                element.scrollIntoView({ block: "nearest", inline: "start" }),
            );
            const offset = await sidebar.evaluate(
                (element) => element.scrollLeft,
            );
            expectProfile(offset).toBeGreaterThan(0);
            const expectSameSidebar = async () => {
                expectProfile(
                    await original.evaluate(
                        (element) =>
                            element ===
                            document.querySelector("[data-sidebar-navigation]"),
                    ),
                ).toBe(true);
                await expectProfile
                    .poll(() =>
                        sidebar.evaluate((element) => element.scrollLeft),
                    )
                    .toBeCloseTo(offset, 0);
            };
            await sidebar.locator('a[href="/saved"]').click();
            await expectProfile(page).toHaveURL(origin + "/saved");
            await expectSameSidebar();

            await ownProfile.click();
            await expectProfile(page).toHaveURL(origin + "/@test_user.name");
            await expectProfile(ownProfile).toHaveAttribute(
                "aria-current",
                "page",
            );
            const userMenu = page.getByRole("button", {
                name: "ユーザー",
                exact: true,
            });
            await expectProfile(userMenu).toBeVisible();
            await expectSameSidebar();
            const detailPath = "/@test_user.name/study-room";
            await page.locator(`.room-card-link[href="${detailPath}"]`).click();
            await expectProfile(page).toHaveURL(origin + detailPath);
            await expectProfile(userMenu).toBeVisible();
            await expectSameSidebar();
            await page.getByRole("link", { name: "戻る", exact: true }).click();
            await expectProfile(page).toHaveURL(origin + "/@test_user.name");
            await expectSameSidebar();
            const search = page.getByRole("textbox", { name: "セットを検索" });
            await expectProfile(
                page.getByText("Unlisted Fixture", { exact: true }),
            ).toBeVisible();
            const privateCard = page.locator(
                `[data-room-list-card="${privateRoom.id}"]`,
            );
            await expectProfile(
                privateCard.getByRole("link", { name: "セットを編集" }),
            ).toBeVisible();
            await search.fill("Private");
            await expectProfile(
                page.locator("[data-room-list-card]"),
            ).toHaveCount(1);
            const save = privateCard.getByRole("button", {
                name: "保存",
                exact: true,
            });
            await save.click();
            await expectProfile
                .poll(() => bookmarks.get(owner)?.has(privateRoom.id))
                .toBe(true);
            await expectProfile(
                privateCard.getByRole("button", { name: "保存を解除" }),
            ).toBeVisible();

            await page.goto(origin + "/@other.user");
            await expectProfile(
                page.locator("[data-room-list-card]"),
            ).toHaveCount(1);
            await search.fill("Private");
            await expectProfile(
                page.locator("[data-room-list-card]"),
            ).toHaveCount(0);
            await search.fill("Other User");
            const otherCard = page.locator(
                `[data-room-list-card="${rooms[5].id}"]`,
            );
            await expectProfile(otherCard).toBeVisible();
            await expectProfile(
                otherCard.getByRole("link", { name: "セットを編集" }),
            ).toHaveCount(0);
            await otherCard
                .getByRole("button", { name: "保存", exact: true })
                .click();
            await expectProfile
                .poll(() => bookmarks.get(owner)?.has(rooms[5].id))
                .toBe(true);
            await expectProfile(
                otherCard.getByRole("button", { name: "保存を解除" }),
            ).toBeVisible();
            await userMenu.click();
            const actions = page.getByRole("menu", {
                name: "ユーザーアクション",
            });
            await expectProfile(
                actions.getByRole("menuitem", { name: "ユーザー設定" }),
            ).toBeVisible();
            await expectProfile(
                actions.getByRole("menuitem", { name: "サインアウト" }),
            ).toBeVisible();

            const legacy = await get("/mine", ownerCookie);
            assert.equal(legacy.location, "/@test_user.name");
            const visitor = await get("/@test_user.name", otherCookie);
            assert.doesNotMatch(
                visitor.body,
                /Unlisted Fixture|Private Fixture/,
            );
        } finally {
            bookmarks.clear();
            await browser.close();
        }
    },
);

test(
    "room details return to the actual profile or feed without adding history",
    { timeout: 90_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            await page.emulateMedia({ colorScheme: "dark" });
            const profile = "/@test_user.name";
            const roomPath = profile + "/study-room";
            await get(roomPath);
            const back = page.getByRole("link", { name: "戻る", exact: true });
            const author = page.getByRole("link", {
                name: /^@\s*test_user\.name$/,
            });
            const card = page.locator(`.room-card-link[href="${roomPath}"]`);
            const observeMorph = (fromScrolledList = false) =>
                page.evaluate((fromScrolledList) => {
                    delete document.documentElement.dataset
                        .testProfileReturnMorph;
                    const observer = new MutationObserver(() => {
                        const overlay = document.querySelector(
                            '[data-room-navigation-overlay="morph"]',
                        );
                        if (!overlay) return;
                        const backdrop = overlay.firstElementChild;
                        const rect = backdrop.getBoundingClientRect();
                        const screen = overlay.getBoundingClientRect();
                        const fillsOverlay =
                            rect.top === screen.top &&
                            rect.bottom === screen.bottom &&
                            rect.left === screen.left &&
                            rect.right === screen.right &&
                            getComputedStyle(backdrop).backgroundColor ===
                                getComputedStyle(document.body).backgroundColor;
                        const header = document.querySelector(
                            "[data-site-frame] > [data-navigation-header]",
                        );
                        const viewport =
                            document.querySelector("[data-room-browse]");
                        const content = viewport.getBoundingClientRect();
                        const expected = document.createElement("div").style;
                        expected.clipPath = `inset(${Math.max(0, content.top - screen.top)}px ${Math.max(0, screen.right - content.right)}px 0 ${Math.max(0, content.left - screen.left)}px)`;
                        const chromeOutsideFade =
                            overlay.parentElement === viewport &&
                            !viewport.querySelector(
                                "[data-navigation-header], [data-sidebar-navigation]",
                            ) &&
                            overlay.style.clipPath === expected.clipPath;
                        const continuousFade =
                            getComputedStyle(header).backgroundColor ===
                                "rgba(0, 0, 0, 0)" &&
                            (!fromScrolledList ||
                                (backdrop.firstElementChild.getBoundingClientRect()
                                    .top < content.top &&
                                    header.getBoundingClientRect().top ===
                                        screen.top));
                        const footer = document.querySelector(
                            "[data-navigation-footer]",
                        );
                        const footerOutsideFade =
                            !viewport.contains(footer) &&
                            getComputedStyle(footer).opacity === "0.5";
                        document.documentElement.dataset.testProfileReturnMorph =
                            JSON.stringify({
                                fillsOverlay,
                                chromeOutsideFade,
                                continuousFade,
                                footerOutsideFade,
                            });
                        observer.disconnect();
                    });
                    observer.observe(document.body, {
                        childList: true,
                        subtree: true,
                    });
                }, fromScrolledList);
            const fadeResults = JSON.stringify({
                fillsOverlay: true,
                chromeOutsideFade: true,
                continuousFade: true,
                footerOutsideFade: true,
            });
            for (const source of [profile, "/latest"]) {
                await page.goto(origin + source);
                await page.waitForFunction(() =>
                    Boolean(history.state?.etbRoomEntry),
                );
                await expect(page.locator("[data-room-list]")).toHaveAttribute(
                    "data-room-list",
                    "ready",
                );
                await expect(card).toBeVisible();
                const sourceEntry = await page.evaluate(
                    () => history.state.etbRoomEntry,
                );
                if (source === profile) {
                    await page.evaluate(() =>
                        window.scrollTo({ top: 120, behavior: "instant" }),
                    );
                    await expect
                        .poll(() =>
                            page
                                .locator("[data-navigation-header]")
                                .evaluate(
                                    (header) =>
                                        header.getBoundingClientRect().bottom,
                                ),
                        )
                        .toBeLessThanOrEqual(0);
                    await observeMorph(true);
                }
                await card.click();
                if (source === profile) {
                    await expect(page.locator("html")).toHaveAttribute(
                        "data-test-profile-return-morph",
                        fadeResults,
                    );
                }
                await expect(page).toHaveURL(origin + roomPath);
                await expect(back).toHaveAttribute("href", source);
                const length = await page.evaluate(() => history.length);
                if (source === profile) {
                    await expect(
                        page.locator("[data-room-navigation-overlay]"),
                    ).toHaveCount(0);
                    await observeMorph();
                    await author.click();
                    await expect(page.locator("html")).toHaveAttribute(
                        "data-test-profile-return-morph",
                        fadeResults,
                    );
                } else {
                    await back.click();
                }
                await expect(page).toHaveURL(origin + source);
                await expect(card).toBeVisible();
                expect(
                    await page.evaluate(() => history.state.etbRoomEntry),
                ).toBe(sourceEntry);
                expect(await page.evaluate(() => history.length)).toBe(length);
                await page.goForward();
                await expect(page).toHaveURL(origin + roomPath);
                await expect(back).toHaveAttribute("href", source);
                await page.keyboard.press("Escape");
                await expect(page).toHaveURL(origin + source);
                await expect(card).toBeVisible();
            }
            await page.goto(origin + roomPath);
            await expect(back).toHaveAttribute("href", "/");
        } finally {
            await browser.close();
        }
    },
);

test(
    "the author link morphs into the profile beside the live sidebar and returns to the source room",
    { timeout: 90_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            await page.emulateMedia({ reducedMotion: "no-preference" });
            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            const profile = "/@test_user.name";
            const roomPath = profile + "/study-room";
            await get(roomPath, ownerCookie);
            await get(profile, ownerCookie);
            await page.goto(origin + "/");
            const sidebar = page.getByRole("navigation", {
                name: "ページナビゲーション",
            });
            const mine = sidebar.getByRole("link", { name: "プロフィール" });
            await expect(mine).toHaveAttribute("href", profile);
            await page.locator(`.room-card-link[href="${roomPath}"]`).click();
            await expect(page).toHaveURL(origin + roomPath, {
                timeout: 15_000,
            });
            await expect(
                page.locator("[data-site-frame] > [data-navigation-header]"),
            ).toHaveCount(1);
            await expect(sidebar).toHaveCount(1);
            await expect(sidebar.locator("[aria-current]")).toHaveCount(0);
            await expect(
                page.locator("[data-room-navigation-overlay]"),
            ).toHaveCount(0);
            const roomEntry = await page.evaluate(
                () => history.state.etbRoomEntry,
            );
            const author = page.getByRole("link", {
                name: /^@\s*test_user\.name$/,
            });
            const back = page.getByRole("link", { name: "戻る", exact: true });

            const observeAuthorMorph = (reverse = false) =>
                page.evaluate((reverse) => {
                    delete document.documentElement.dataset.testAuthorMorph;
                    const header = document.querySelector(
                        "[data-navigation-header]",
                    );
                    const start = header.getBoundingClientRect();
                    const sidebar = document.querySelector(
                        "[data-sidebar-navigation]",
                    );
                    const sidebarStart = sidebar.getBoundingClientRect();
                    const observer = new MutationObserver(() => {
                        const overlay = document.querySelector(
                            '[data-room-navigation-overlay="morph"]',
                        );
                        const target = document.querySelector(
                            '[data-navigation-morphing][data-navigation-morph-target="profile:test_user.name"]',
                        );
                        if (!overlay || !target) return;
                        const live = document.querySelector(
                            "[data-site-frame] > [data-navigation-header]",
                        );
                        const rect = live.getBoundingClientRect();
                        const liveSidebar = document.querySelector(
                            "[data-sidebar-navigation]",
                        );
                        const sidebarRect = liveSidebar.getBoundingClientRect();
                        document.documentElement.dataset.testAuthorMorph =
                            JSON.stringify({
                                correctTarget: reverse
                                    ? target.matches("a")
                                    : !target.matches("a"),
                                transforming:
                                    getComputedStyle(target).transform !==
                                    "none",
                                stableHeader:
                                    header === live &&
                                    rect.x === start.x &&
                                    rect.y === start.y,
                                visibleHeader: header.contains(
                                    document.elementFromPoint(
                                        rect.x + 2,
                                        rect.y + 2,
                                    ),
                                ),
                                stableSidebar:
                                    sidebar === liveSidebar &&
                                    sidebarRect.x === sidebarStart.x &&
                                    sidebarRect.y === sidebarStart.y,
                                chromeOutsideMorph:
                                    overlay.parentElement.matches(
                                        "[data-room-browse]",
                                    ) &&
                                    !overlay.querySelector(
                                        "[data-navigation-header], [data-sidebar-navigation]",
                                    ),
                            });
                        observer.disconnect();
                    });
                    observer.observe(document.body, {
                        childList: true,
                        subtree: true,
                        attributes: true,
                        attributeFilter: ["data-navigation-morphing"],
                    });
                }, reverse);
            const morphResults = JSON.stringify({
                correctTarget: true,
                transforming: true,
                stableHeader: true,
                visibleHeader: true,
                stableSidebar: true,
                chromeOutsideMorph: true,
            });
            const finishMorph = async (path) => {
                await expect(page).toHaveURL(origin + path);
                await expect(page.locator("html")).toHaveAttribute(
                    "data-test-author-morph",
                    morphResults,
                );
                await expect(
                    page.locator("[data-room-navigation-overlay]"),
                ).toHaveCount(0);
            };

            await observeAuthorMorph();
            await author.click();
            await finishMorph(profile);
            await expect(mine).toHaveAttribute("aria-current", "page");
            await expect(back).toHaveAttribute("href", roomPath);
            const profileEntry = await page.evaluate(
                () => history.state.etbRoomEntry,
            );
            const length = await page.evaluate(() => history.length);

            await observeAuthorMorph(true);
            // Activate the same control twice before the first popstate can commit.
            await back.evaluate((link) => {
                link.click();
                link.click();
            });
            await finishMorph(roomPath);
            assert.equal(
                await page.evaluate(() => history.state.etbRoomEntry),
                roomEntry,
            );
            assert.equal(await page.evaluate(() => history.length), length);

            await observeAuthorMorph();
            await page.goForward();
            await finishMorph(profile);
            assert.equal(
                await page.evaluate(() => history.state.etbRoomEntry),
                profileEntry,
            );
            await expect(back).toHaveAttribute("href", roomPath);
            await observeAuthorMorph(true);
            await page.keyboard.press("Escape");
            await finishMorph(roomPath);
            assert.equal(
                await page.evaluate(() => history.state.etbRoomEntry),
                roomEntry,
            );
        } finally {
            await browser.close();
        }
    },
);

test("legacy links follow profile renames and preserve query values and UUID aliases", async () => {
    const path = "/@test_user.name/study-room?key=a+b&key=c&empty=";
    for (const link of ["/study-room", "/" + publicRoom.id]) {
        const response = await get(link + "?key=a+b&key=c&empty=");
        assert.equal(response.status, 307);
        assert.equal(response.location, path);
    }
    assert.equal((await get("/no-profile?key=a")).status, 200);
    const escaped = await get("/legacy%2540link");
    assert.equal(escaped.status, 200);
    assert.match(escaped.body, /<h1\b[^>]*>Room With A Literal Percent<\/h1>/);
    assert.match(
        escaped.body,
        /rel="canonical" href="https:\/\/etb\.test\/legacy%2540link"/,
    );
    assert.equal((await get("/legacy%40link")).status, 404);

    const internal = await get("/~profiles/test_user.name/study-room?key=1");
    assert.equal(internal.status, 307);
    assert.equal(internal.location, "/@test_user.name/study-room?key=1");
    for (const target of [
        internal.location,
        "/%40test_user.name/study-room?key=1",
    ]) {
        const mapped = await get(target);
        assert.equal(mapped.status, 200);
        assert.equal(mapped.location, null);
    }

    profiles[0].username = "renamed.user";
    try {
        assert.equal(
            (await get("/study-room")).location,
            "/@renamed.user/study-room",
        );
        const oldPublicURL = await get(
            "/@test_user.name/study-room?source=old",
        );
        assert.equal(oldPublicURL.status, 307);
        assert.equal(
            oldPublicURL.location,
            "/@renamed.user/study-room?source=old",
        );
        assert.equal((await get("/@test_user.name/link-only")).status, 404);
        assert.equal(
            (await get("/@test_user.name/password-room", privatePlayCookie))
                .status,
            404,
        );
        assert.equal((await get("/@test_user.name")).status, 404);
        assert.equal((await get("/@renamed.user")).status, 200);
        assert.equal((await get("/@renamed.user/study-room")).status, 200);
    } finally {
        profiles[0].username = "test_user.name";
    }
});

test("a private legacy URL shows the existing gate before revealing a canonical URL", async () => {
    const gate = await get("/password-room?key=1");
    assert.equal(gate.status, 200);
    assert.equal(gate.location, null);
    assert.match(gate.body, /data-room-password-gate/);
    assertChrome(gate.body, { sidebar: true });
    assert.doesNotMatch(gate.body, /@test_user\.name|Private Fixture/);
    const canonicalGate = await get("/@test_user.name/password-room");
    assert.match(canonicalGate.body, /data-room-password-gate/);
    assertChrome(canonicalGate.body, { sidebar: true });
    assert.equal((await get("/@other.user/password-room")).status, 404);
    assert.equal(
        (await get("/password-room?key=1", privatePlayCookie)).location,
        "/@test_user.name/password-room?key=1",
    );
    assert.match(
        (await get("/@test_user.name/password-room", privatePlayCookie)).body,
        /Private Fixture/,
    );
    assert.match(
        (await get("/@test_user.name/link-only")).body,
        /Unlisted Fixture/,
    );
});

test(
    "the owner can remove a private password and old grants no longer open the room",
    { timeout: 90_000 },
    async () => {
        const path = "/@test_user.name/password-room";
        const browser = await chromium.launch();
        const original = { ...privateRoom };
        try {
            const page = await browser.newPage();
            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            await page.goto(origin + path + "/edit");
            await page
                .getByRole("button", { name: "公開設定", exact: true })
                .first()
                .click();
            const dialog = page.getByRole("dialog", { name: "公開設定" });
            const toggle = dialog.getByRole("button", {
                name: "パスワードを設定",
                exact: true,
            });
            const password = dialog.getByLabel("パスワード", { exact: true });
            const confirmation = dialog.getByLabel("パスワードの確認", {
                exact: true,
            });
            await expect(toggle).toHaveAttribute("aria-pressed", "true");
            await expect(password).toBeEnabled();
            for (const visibility of ["公開", "限定公開"]) {
                await dialog
                    .getByRole("button", { name: visibility, exact: true })
                    .click();
                await expect(toggle).toBeDisabled();
                await expect(password).toBeDisabled();
                await expect(confirmation).toBeDisabled();
            }
            await dialog
                .getByRole("button", { name: "非公開", exact: true })
                .click();
            await expect(toggle).toBeEnabled();
            await toggle.click();
            await expect(toggle).toHaveAttribute("aria-pressed", "false");
            await expect(password).toBeDisabled();
            await expect(confirmation).toBeDisabled();
            await dialog
                .getByRole("button", { name: "完了", exact: true })
                .click();
            await expect.poll(() => privateRoom.has_password).toBe(false);
            assert.equal(privateRoom.visibility, "private");

            for (const cookie of [
                undefined,
                otherCookie,
                privatePlayCookie,
                legacyPrivatePlayCookie,
                privateOwnerPlayCookie,
            ]) {
                for (const alias of [
                    path,
                    "/password-room",
                    "/" + privateRoom.id,
                ]) {
                    const denied = await get(alias, cookie);
                    assert.equal(denied.status, 404);
                    assert.doesNotMatch(
                        denied.body,
                        /Private Fixture|data-room-password-gate/,
                    );
                }
                assert.equal(
                    (await get(path + "/offline", cookie)).location,
                    path,
                );
                assert.equal(
                    (await get(path + "/online", cookie)).location,
                    path,
                );
            }
            const detail = await get(path, ownerCookie);
            assert.equal(detail.status, 200);
            assert.match(detail.body, /Private Fixture/);
            assert.doesNotMatch(detail.body, /data-room-password-gate/);
            await page.goto(origin + path);
            await page
                .getByRole("main")
                .getByRole("button", { name: "オフライン", exact: true })
                .click();
            const playMenu = page.getByRole("menu");
            await expect(playMenu).toBeVisible();
            await expect(page.getByRole("dialog")).toHaveCount(0);
            await expect(page.locator('input[type="password"]')).toHaveCount(0);
            await expect(
                page.getByRole("button", { name: "続ける", exact: true }),
            ).toHaveCount(0);
            await playMenu
                .getByRole("menuitem", { name: "カード", exact: true })
                .click();
            await expect(page).toHaveURL(
                origin + path + "/offline?answerMode=card",
            );
            const start = page.getByRole("button", { name: "ゲームを開始" });
            await expect(start).toBeEnabled();
            await expect(
                page.getByRole("button", { name: "解答を表示" }),
            ).toHaveCount(0);
            await start.click();
            await expect(
                page.getByRole("button", { name: "解答を表示" }),
            ).toBeEnabled();
            assert.equal(
                (
                    await get(
                        path + "/offline",
                        ownerCookie + "; " + privateOwnerPlayCookie,
                    )
                ).status,
                200,
            );
            assert.equal(
                (
                    await get(
                        path + "/online",
                        ownerCookie + "; " + privateOwnerPlayCookie,
                    )
                ).status,
                200,
            );
        } finally {
            Object.assign(privateRoom, original);
            await browser.close();
        }
    },
);

test("edit and play subroutes enforce their existing authorization and preserve queries", async () => {
    const editorPath = "/@test_user.name/study-room/edit";
    assert.equal((await get("/study-room/edit")).location, "/sign-in");
    assert.equal(
        (await get("/@test_user.name/study-room/edit", otherCookie)).status,
        404,
    );
    assert.equal(
        (await get("/@other.user/study-room/edit", ownerCookie)).status,
        404,
    );
    assert.equal(
        (await get("/study-room/edit?view=cards", ownerCookie)).location,
        editorPath + "?view=cards",
    );
    assert.equal(
        (await get("/" + publicRoom.id + "/edit?view=cards", ownerCookie))
            .status,
        404,
    );
    assert.equal(
        (await get("/@test_user.name/" + publicRoom.id + "/edit", ownerCookie))
            .status,
        404,
    );
    const editor = await get(editorPath, ownerCookie);
    assert.equal(editor.status, 200);
    assert.match(editor.body, /data-room-editor/);
    assert.doesNotMatch(editor.body, /data-sidebar-navigation/);
    assertChrome(editor.body, { sidebar: false });
    assert.equal(
        (await get(editorPath.replace("/@", "/%40"), ownerCookie)).status,
        200,
    );

    assert.equal(
        (await get("/password-room/offline?source=test")).location,
        "/password-room?source=test",
    );
    assert.equal(
        (await get("/missing-room/offline?source=test")).location,
        "/missing-room?source=test",
    );
    for (const mode of ["offline", "online"]) {
        const query = "?answerMode=typing&source=test";
        const target = "/@test_user.name/study-room/" + mode + query;
        assert.equal(
            (await get("/study-room/" + mode + query, playCookie)).location,
            target,
        );
        assert.equal(
            (await get("/" + publicRoom.id + "/" + mode + query, playCookie))
                .location,
            target,
        );
        const game = await get(target, playCookie);
        assert.equal(game.status, 200);
        assert.doesNotMatch(game.body, /data-sidebar-navigation/);
        assert.match(game.body, /data-page-without-header/);
        assert.equal(
            (await get(target.replace("/@", "/%40"), playCookie)).status,
            200,
        );
        const wrongOwner = await get(
            "/@other.user/study-room/" + mode + query,
            playCookie,
        );
        assert.equal(wrongOwner.status, 307);
        assert.equal(wrongOwner.location, target);
        const wrongOwnerLegacy = await get(
            "/@other.user/" + publicRoom.id + "/" + mode + query,
            playCookie,
        );
        assert.equal(wrongOwnerLegacy.status, 307);
        assert.equal(wrongOwnerLegacy.location, target);
        assert.equal(
            (await get("/@other.user/link-only/" + mode, unlistedPlayCookie))
                .status,
            404,
        );
        assert.equal(
            (await get("/@other.user/password-room/" + mode, privatePlayCookie))
                .status,
            404,
        );
        const guest = await get("/@other.user/study-room/" + mode + query);
        assert.equal(guest.location, "/@other.user/study-room" + query);
        assert.equal(
            (await get(guest.location)).location,
            "/@test_user.name/study-room" + query,
        );
        assert.equal(
            (await get(target, privatePlayCookie)).location,
            "/@test_user.name/study-room" + query,
        );
    }
});

test(
    "not-found pages have one header and no sidebar on direct requests or client history",
    { timeout: 90_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            const header = page.locator("[data-navigation-header]");
            const sidebar = page.locator("[data-sidebar-navigation]");
            const cursor = page.locator("[data-slide-cursor]");
            async function expectNotFound() {
                await expect(
                    page.getByRole("heading", { name: "404", exact: true }),
                ).toBeVisible();
                await expect(header).toHaveCount(1);
                await expect(header).toBeVisible();
                await expect(sidebar).toBeHidden();
            }
            for (const path of [
                "/@missing.user",
                "/%40test_user.name/missing-room",
                "/@other.user/link-only",
                "/does/not/exist/here",
            ]) {
                const response = await page.goto(origin + path);
                assert.equal(response.status(), 404, path);
                await expectNotFound();
            }

            if (production) {
                const roomPath = "/@test_user.name/study-room";
                await page.goto(origin + "/latest");
                const card = page.locator(
                    `.room-card-link[href="${roomPath}"]`,
                );
                // Detail prefetch now requires navigation intent, not viewport entry.
                const [prefetched] = await Promise.all([
                    page.waitForResponse(
                        (response) =>
                            decodeURI(new URL(response.url()).pathname) ===
                                roomPath &&
                            response.request().headers().rsc === "1",
                    ),
                    card.hover(),
                ]);
                assert.ok(prefetched.ok());
                await card.click();
                await expect(
                    page.getByRole("heading", {
                        name: "Public Study Room",
                        exact: true,
                    }),
                ).toBeVisible();
                await expect(sidebar).toBeVisible();
            }

            await page.goto(origin + "/%40test_user.name/study-room");
            await expect(sidebar).toBeVisible();
            await header.evaluate((element) =>
                element.setAttribute("data-test-persistent-header", "true"),
            );
            await expect(cursor).toHaveCount(1);
            await cursor.evaluate((element) =>
                element.setAttribute("data-test-persistent-cursor", "true"),
            );
            profiles[0].username = "renamed.user";
            await page
                .getByRole("link", { name: /^@\s*test_user\.name$/ })
                .click();
            await expect(page).toHaveURL(origin + "/@test_user.name");
            await expectNotFound();
            await expect(header).toHaveAttribute(
                "data-test-persistent-header",
                "true",
            );
            await expect(cursor).toHaveAttribute(
                "data-test-persistent-cursor",
                "true",
            );

            profiles[0].username = "test_user.name";
            await page.goBack();
            await expect(page).toHaveURL(
                origin + "/%40test_user.name/study-room",
            );
            await expect(
                page.getByRole("heading", {
                    name: "Public Study Room",
                    exact: true,
                }),
            ).toBeVisible();
            await expect(sidebar).toBeVisible();
            await expect(header).toHaveAttribute(
                "data-test-persistent-header",
                "true",
            );

            profiles[0].username = "renamed.user";
            await page.goForward();
            await expectNotFound();
            await page
                .getByRole("button", { name: "ホームに戻る", exact: true })
                .click();
            await expect(page).toHaveURL(origin + "/");
            await expect(sidebar).toBeVisible();
            await expect(header).toHaveCount(1);
            await expect(header).toHaveAttribute(
                "data-test-persistent-header",
                "true",
            );
        } finally {
            profiles[0].username = "test_user.name";
            await browser.close();
        }
    },
);

test(
    "password, editor and game screens keep their standalone layouts",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            const header = page.locator("[data-navigation-header]");
            const sidebar = page.locator("[data-sidebar-navigation]");
            const roomPath = origin + "/@test_user.name/";

            await page.goto(roomPath + "password-room");
            await expect(
                page.locator("[data-room-password-gate]"),
            ).toBeVisible();
            await expect(header).toHaveCount(1);
            await expect(header).toBeVisible();
            await expect(sidebar).toBeHidden();

            const cookie = (pair) => {
                const [name, value] = pair.split("=");
                return { name, value, url: origin };
            };
            await page
                .context()
                .addCookies([cookie(ownerCookie), cookie(playCookie)]);
            await page.goto(roomPath + "study-room/edit");
            await expect(page.locator("[data-room-editor]")).toBeVisible();
            await expect(header).toHaveCount(1);
            await expect(header).toBeVisible();
            await expect(sidebar).toHaveCount(0);

            for (const mode of ["offline", "online"]) {
                const response = await page.goto(
                    roomPath + "study-room/" + mode,
                );
                assert.equal(response.status(), 200);
                await expect(
                    page.locator("[data-page-without-header]"),
                ).toHaveCount(1);
                await expect(header).toBeHidden();
                await expect(sidebar).toHaveCount(0);
                expect(
                    await page
                        .locator("[data-navigation-viewport]")
                        .evaluate((element) => ({
                            top: element.getBoundingClientRect().top,
                            fillsViewport:
                                Math.abs(
                                    element.clientHeight - window.innerHeight,
                                ) <= 1,
                        })),
                ).toEqual({ top: 0, fillsViewport: true });
            }
        } finally {
            await browser.close();
        }
    },
);

test(
    "applying a room link saves edits, replaces the editor URL and reports duplicate links",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        const originalRoom = { ...publicRoom };
        const finishRename = Promise.withResolvers();
        let renameStarted = false;
        beforeRoomPatch = (changes) => {
            if (changes.link === "renamed-study") {
                renameStarted = true;
                return finishRename.promise;
            }
        };

        try {
            const page = await browser.newPage();
            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            const url = origin + "/@test_user.name/study-room/edit";
            const foreignOrigin = await page.request.post(
                origin + "/api/room-update",
                {
                    headers: { origin: "https://another.example" },
                    data: {
                        room: { id: publicRoom.id, link: "another-link" },
                        expectedEditVersion: publicRoom.edit_version,
                    },
                },
            );
            assert.equal(foreignOrigin.status(), 403);
            assert.equal(publicRoom.link, originalRoom.link);

            const requestStart = requestLog.length;
            await page.goto(origin + "/@test_user.name/study-room");
            await page.getByRole("link", { name: "編集", exact: true }).click();
            await expect(page).toHaveURL(url);
            await expect
                .poll(() =>
                    requestLog
                        .slice(requestStart)
                        .some(
                            ({ params }) =>
                                params.get("id") === "eq." + publicRoom.id &&
                                !params.has("user_id") &&
                                params.get("select")?.includes("edit_version"),
                        ),
                )
                .toBe(true);
            const editor = page.locator("[data-room-editor]");
            const link = page.getByLabel("リンク", { exact: true });
            const answer = page.getByLabel("回答", { exact: true });
            const apply = page.getByRole("button", { name: "変更を適応" });
            const renamed = origin + "/@test_user.name/renamed-study";
            await expect(apply).toBeHidden();
            await link.fill("renamed-study");
            await answer.fill("auto-saved before applying the link");
            await expect
                .poll(() => publicRoom.items[0]?.answer)
                .toBe("auto-saved before applying the link");
            assert.equal(publicRoom.link, originalRoom.link);
            await expect(page).toHaveURL(url);

            await answer.fill("saved when applying the link");
            await apply.click();
            await expect
                .poll(() => renameStarted, { timeout: 15_000 })
                .toBe(true);
            await expect(page).toHaveURL(url);
            assert.equal(publicRoom.link, originalRoom.link);
            finishRename.resolve();

            await expect(page).toHaveURL(renamed + "/edit");
            assert.equal(publicRoom.link, "renamed-study");
            await expect(answer).toHaveValue("saved when applying the link");
            await expect(apply).toBeHidden();

            await link.fill("link-only");
            await answer.fill("edited with a taken link");
            await apply.click();
            const linkError = editor
                .getByRole("alert")
                .filter({ hasText: "このリンクはすでに使用されています。" });
            await expect(linkError).toHaveCount(1);
            await expect(linkError).toBeVisible();
            await expect
                .poll(() => publicRoom.items[0]?.answer)
                .toBe("edited with a taken link");
            assert.equal(publicRoom.link, "renamed-study");
            await expect(page).toHaveURL(renamed + "/edit");
            const input = await link.boundingBox();
            const error = await linkError.boundingBox();
            assert.equal(Math.round(error.y - input.y - input.height), 16);

            await link.fill("renamed-study");
            await expect(linkError).toHaveCount(0);
            await page
                .getByRole("button", { name: "戻る", exact: true })
                .click();
            await expect(page).toHaveURL(renamed);
            await expect(
                page.locator(
                    "[data-room-detail][data-navigation-morph-target]",
                ),
            ).toBeVisible();
            assert.equal(
                (await get("/@test_user.name/study-room/edit", ownerCookie))
                    .status,
                404,
            );

            await page.getByRole("link", { name: "編集", exact: true }).click();
            await expect(page).toHaveURL(renamed + "/edit");
            await expect(link).toHaveValue("renamed-study");
            await expect(answer).toHaveValue("edited with a taken link");
            await link.fill("renamed-again");
            await apply.click();
            await expect(page).toHaveURL(
                origin + "/@test_user.name/renamed-again/edit",
            );
            assert.equal(publicRoom.link, "renamed-again");
            await page.goBack();
            await expect(page).toHaveURL(
                origin + "/@test_user.name/renamed-again",
            );
            await expect(
                page.locator(
                    "[data-room-detail][data-navigation-morph-target]",
                ),
            ).toBeVisible();

            const oldEditor = await page.goto(url);
            assert.equal(oldEditor.status(), 404);
            const reloaded = await page.reload();
            assert.equal(reloaded.status(), 404);
        } catch (error) {
            throw new Error(nextOutput.slice(-4500), { cause: error });
        } finally {
            finishRename.resolve();
            beforeRoomPatch = undefined;
            await browser.close();
            Object.assign(publicRoom, originalRoom);
        }
    },
);

test(
    "applying a link already saved by another editor also saves the local draft",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        const originalRoom = { ...publicRoom };
        try {
            const page = await browser.newPage();
            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            await page.goto(origin + "/@test_user.name/study-room/edit");
            await page.waitForLoadState("networkidle");
            const newLink = "concurrent-link";
            let conflict = false;
            await page.route("**/api/room-update", async (route) => {
                if (
                    route.request().postDataJSON().room.link === newLink &&
                    !conflict
                ) {
                    conflict = true;
                    Object.assign(publicRoom, {
                        link: newLink,
                        edit_version: publicRoom.edit_version + 1,
                    });
                }
                await route.continue();
            });

            await page.getByLabel("リンク", { exact: true }).fill(newLink);
            const answer = page.getByLabel("回答", { exact: true });
            await answer.fill("local draft after rebase");
            await page.getByRole("button", { name: "変更を適応" }).click();
            await expect(page).toHaveURL(
                origin + "/@test_user.name/" + newLink + "/edit",
            );
            assert.equal(conflict, true);
            assert.equal(
                publicRoom.items[0].answer,
                "local draft after rebase",
            );
            await expect(answer).toHaveValue("local draft after rebase");
        } finally {
            await browser.close();
            Object.assign(publicRoom, originalRoom);
        }
    },
);

test(
    "room search falls back to keywords and reports unexpected incidents",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            const logs = [];
            const incidents = [];
            page.on("console", (message) => {
                if (message.text().startsWith("[room-search]"))
                    logs.push(message.type());
            });
            await page.route("**/ingest/i/v0/e/", async (route) => {
                const payload = route.request().postDataJSON();
                if (
                    payload?.properties?.operation ===
                    "room.semantic_search_request"
                )
                    incidents.push(payload);
                await route.fulfill({ json: {} });
            });
            const replies = [
                (route) =>
                    route.fulfill({
                        json: { mode: "keyword", retryAfter: 30 },
                    }),
                (route) => route.fulfill({ json: { ids: [rooms[4].id] } }),
                (route) =>
                    route.fulfill({
                        status: 503,
                        json: { error: "AI search unavailable" },
                    }),
                (route) => route.abort(),
            ];
            await page.route("**/api/room-search", (route) =>
                replies.shift()(route),
            );
            await page.goto(origin + "/latest");
            const search = page.getByRole("textbox", { name: "セットを検索" });
            const cards = page.locator("[data-room-list-card]");
            const submit = async (query) => {
                await search.fill(query);
                await search.press("Enter");
            };

            await submit("Public Study");
            await expect(cards).toHaveCount(1);
            await expect(cards).toHaveAttribute(
                "data-room-list-card",
                publicRoom.id,
            );
            await submit("ranked");
            await expect(cards).toHaveAttribute(
                "data-room-list-card",
                rooms[4].id,
            );
            await submit("Public Study");
            await expect(cards).toHaveAttribute(
                "data-room-list-card",
                publicRoom.id,
            );
            await submit("Room Named Online");
            await expect(cards.first()).toHaveAttribute(
                "data-room-list-card",
                rooms[7].id,
            );
            await expect(cards).toHaveCount(5);
            // An ordinary keyword fallback is informational. Unexpected
            // failures are reported to PostHog instead of console warnings.
            await expect.poll(() => logs).toEqual(["info"]);
            if (production) {
                await expect
                    .poll(() =>
                        incidents.map(({ event, properties }) => ({
                            event,
                            code: properties.error_code,
                            outcome: properties.outcome,
                            fallback: properties.fallback,
                            personProfile: properties.$process_person_profile,
                        })),
                    )
                    .toEqual([
                        {
                            event: "$exception",
                            code: "operation_failed",
                            outcome: "degraded",
                            fallback: "keyword_search",
                            personProfile: false,
                        },
                        {
                            event: "$exception",
                            code: "TypeError",
                            outcome: "degraded",
                            fallback: "keyword_search",
                            personProfile: false,
                        },
                    ]);
            } else {
                assert.deepEqual(incidents, []);
            }
            assert.equal(replies.length, 0);
            await expect(
                page.getByText(
                    /キーワード検索の結果を表示しています|AI検索は|AI search unavailable/,
                ),
            ).toHaveCount(0);
        } finally {
            await browser.close();
        }
    },
);

test(
    "format toggles save, and a card-only room requires explicit start and blocks disabled URLs",
    { timeout: 60_000 },
    async () => {
        const originalRoom = { ...unlistedRoom };
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage();
            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            const editorUrl = origin + "/@test_user.name/link-only/edit";
            await page.goto(editorUrl);
            const settings = page.getByRole("region", {
                name: "設定",
                exact: true,
            });
            const openFormats = settings.getByRole("button", {
                name: "学習形式",
                exact: true,
            });
            const formats = page.getByRole("dialog", {
                name: "学習形式",
                exact: true,
            });
            const typing = formats.getByRole("button", {
                name: "タイピング",
                exact: true,
            });
            const choice = formats.getByRole("button", {
                name: "選択",
                exact: true,
            });
            await expect(formats).toHaveCount(0);
            await expect(
                page.getByRole("button", { name: "タイピング", exact: true }),
            ).toHaveCount(0);
            await expect(
                page.getByRole("button", { name: "選択", exact: true }),
            ).toHaveCount(0);
            await expect(settings).toHaveAttribute(
                "data-editor-ready",
                "true",
                { timeout: 15_000 },
            );
            await openFormats.click();
            await expect(formats).toBeVisible();
            await expect(typing).toHaveAttribute("aria-pressed", "true");
            await expect(choice).toHaveAttribute("aria-pressed", "true");
            await typing.click();
            await choice.click();
            await formats
                .getByRole("button", { name: "完了", exact: true })
                .click();
            await expect(formats).toHaveCount(0);
            await expect
                .poll(() => unlistedRoom.disabled_formats)
                .toEqual(["typing", "multiple_choice"]);
            await page.reload();
            await expect(settings).toHaveAttribute(
                "data-editor-ready",
                "true",
                { timeout: 15_000 },
            );
            await openFormats.click();
            await expect(typing).toHaveAttribute("aria-pressed", "false");
            await expect(choice).toHaveAttribute("aria-pressed", "false");

            const detail = "/@test_user.name/link-only";
            for (const answerMode of ["input", "selection"]) {
                const response = await get(
                    detail +
                        "/offline?answerMode=" +
                        answerMode +
                        "&source=direct",
                    unlistedPlayCookie,
                );
                assert.equal(response.status, 307);
                assert.equal(
                    response.location,
                    detail + "/offline?answerMode=card&source=direct",
                );
            }
            const guest = await browser.newPage();
            await guest.goto(origin + detail);
            const offline = guest.getByRole("button", {
                name: "オフライン",
                exact: true,
            });
            await expect(
                guest.locator("[data-room-play-controls]"),
            ).toHaveAttribute("data-hydrated", "true");
            await expect(offline).toBeEnabled();
            await offline.click();
            await expect(
                guest.getByRole("menu", { name: "学習形式" }),
            ).toHaveCount(0);
            await expect(guest).toHaveURL(
                origin + detail + "/offline?answerMode=card",
            );
            const start = guest.getByRole("button", { name: "ゲームを開始" });
            const reveal = guest.getByRole("button", { name: "解答を表示" });
            await expect(start).toBeEnabled();
            await expect(reveal).toHaveCount(0);
            await start.click();
            await expect(reveal).toBeEnabled();
            await expect(start).toHaveCount(0);
        } finally {
            await browser.close();
            Object.assign(unlistedRoom, originalRoom);
        }
    },
);

test(
    "profile edits persist for the owner and a username change replaces the URL",
    { timeout: 60_000 },
    async () => {
        const browser = await chromium.launch();
        const profile = profiles[0];
        const originalProfile = { ...profile };
        try {
            const page = await browser.newPage();
            const oldPath = "/@test_user.name";
            const newPath = "/@renamed.profile";
            await page.goto(origin + oldPath);
            const publicName = page.getByRole("heading", {
                name: "Profile Owner",
            });
            const publicUsername = page
                .locator("p")
                .filter({ hasText: /^@test_user\.name$/ });
            const publicBio = page
                .locator("p")
                .filter({ hasText: /^Public biography$/ });
            await expect(publicName).toBeVisible();
            await expect(publicUsername).toBeVisible();
            await expect(publicBio).toBeVisible();
            for (const field of ["表示名", "ユーザー名", "自己紹介"]) {
                await expect(
                    page.getByRole("textbox", { name: field }),
                ).toHaveCount(0);
            }
            const profileTextLayout = (locator) =>
                locator.evaluate((element) => {
                    const { top, height } = element.getBoundingClientRect();
                    const style = getComputedStyle(element);
                    return {
                        top,
                        height,
                        fontFamily: style.fontFamily,
                        fontSize: style.fontSize,
                        fontWeight: style.fontWeight,
                        lineHeight: style.lineHeight,
                    };
                });
            const publicLayout = await Promise.all(
                [publicName, publicUsername, publicBio].map(profileTextLayout),
            );

            const [name, value] = ownerCookie.split("=");
            await page.context().addCookies([{ name, value, url: origin }]);
            await page.reload();
            const username = page.getByRole("textbox", { name: "ユーザー名" });
            const displayName = page.getByRole("textbox", { name: "表示名" });
            const bio = page.getByRole("textbox", { name: "自己紹介" });
            const apply = page.getByRole("button", { name: "変更を適応" });
            const ownProfile = page.getByRole("link", { name: "プロフィール" });

            await expect(username).toHaveValue("test_user.name");
            await expect(apply).toBeHidden();
            const ownerLayout = await Promise.all(
                [displayName, username, bio].map(profileTextLayout),
            );
            assert.deepEqual(ownerLayout, publicLayout);
            await username.fill("other.user");
            await displayName.fill("Updated display name");
            await bio.fill("");
            await apply.click();
            await expect(
                page.getByRole("alert").filter({
                    hasText: "このユーザー名はすでに使用されています。",
                }),
            ).toBeVisible();
            assert.deepEqual(profile, originalProfile);
            await expect(page).toHaveURL(origin + oldPath);

            await username.fill("test_user.name");
            await apply.click();
            await expect
                .poll(() => profile.display_name)
                .toBe("Updated display name");
            assert.equal(profile.bio, "");
            await expect(apply).toBeHidden();
            await expect(page).toHaveURL(origin + oldPath);

            await username.fill("renamed.profile");
            await bio.fill("Updated biography\nSecond line");
            await apply.click();
            await expect(page).toHaveURL(origin + newPath);
            await expect(username).toHaveValue("renamed.profile");
            await expect(bio).toHaveValue("Updated biography\nSecond line");
            await expect(ownProfile).toHaveAttribute("href", newPath);
            assert.equal((await get(oldPath)).status, 404);
            assert.equal(profile.username, "renamed.profile");
            assert.equal(profile.bio, "Updated biography\nSecond line");
            const visitor = await browser.newPage();
            await visitor.goto(origin + newPath);
            const biography = visitor
                .locator("p")
                .filter({ hasText: /Updated biography/ });
            await expect(biography).toHaveCSS("white-space", "pre-wrap");
            assert.equal(await biography.textContent(), profile.bio);
            await page.reload();
            await expect(displayName).toHaveValue("Updated display name");
        } finally {
            await browser.close();
            Object.assign(profile, originalProfile);
        }
    },
);
