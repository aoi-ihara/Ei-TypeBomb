/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { NextRequest, NextResponse } = require("next/server");

const root = path.join(__dirname, "..");
const compiledProxy = ts.transpileModule(
    readFileSync(path.join(root, "proxy.ts"), "utf8"),
    {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
        },
    },
).outputText;

function proxyFixture({ beta = "true", refresh = false } = {}) {
    const exports = {};
    const calls = [];
    const cookieOptions = { path: "/", httpOnly: true, secure: true };
    vm.runInNewContext(compiledProxy, {
        exports,
        process: {
            env: {
                NEXT_PUBLIC_BETA_ENVIRONMENT: beta,
                NEXT_PUBLIC_ETB_API_SUPABASE_URL: "https://supabase.example",
                NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE: "anon",
            },
        },
        require(name) {
            if (name === "next/server") return { NextResponse };
            if (name === "@/lib/db/cookie-options") return { cookieOptions };
            if (name === "@supabase/ssr") {
                return {
                    createServerClient: (_url, _key, { cookies }) => ({
                        auth: {
                            async getClaims() {
                                calls.push("claims");
                                if (!refresh) return;
                                cookies.setAll(
                                    [
                                        {
                                            name: "sb-example-auth-token.0",
                                            value: "fresh",
                                            options: cookieOptions,
                                        },
                                    ],
                                    { "cache-control": "private, no-store" },
                                );
                                cookies.setAll(
                                    [
                                        {
                                            name: "sb-example-auth-token.1",
                                            value: "part",
                                            options: cookieOptions,
                                        },
                                    ],
                                    {},
                                );
                            },
                        },
                    }),
                };
            }
            throw Error("Unexpected module: " + name);
        },
    });
    return { ...exports, calls };
}

test("requests without Supabase cookies reach pages and API handlers without session I/O", async () => {
    for (const beta of ["false", "true"]) {
        const { proxy, calls } = proxyFixture({ beta });
        for (const url of [
            "/",
            "/latest",
            "/mine",
            "/sign-in",
            "/auth/confirm",
            "/api/oauth/token",
            "/api/mcp",
        ]) {
            const response = await proxy(
                new NextRequest("https://etb.example" + url),
            );
            assert.equal(response.headers.get("x-middleware-next"), "1", url);
        }
        const action = await proxy(
            new NextRequest("https://etb.example/room/offline", {
                method: "POST",
                headers: { "next-action": "id" },
            }),
        );
        assert.equal(action.headers.get("x-middleware-next"), "1");
        assert.deepEqual(calls, []);
    }
});

test("cookie-bearing requests refresh Supabase claims and only rewrite feed pages", async () => {
    for (const beta of ["false", "true"]) {
        const { proxy, calls } = proxyFixture({ beta, refresh: true });
        for (const [url, destination] of [
            ["/?q=typing", "/viewer-feed-internal?q=typing"],
            ["/latest", "/viewer-feed-internal/latest"],
            ["/room/offline", null],
        ]) {
            const request = new NextRequest("https://etb.example" + url, {
                headers: { cookie: "sb-example-auth-token.0=old" },
            });
            const response = await proxy(request);
            assert.equal(
                response.headers.get("x-middleware-rewrite"),
                destination ? "https://etb.example" + destination : null,
            );
            if (!destination)
                assert.equal(response.headers.get("x-middleware-next"), "1");
            assert.equal(
                request.cookies.get("sb-example-auth-token.0").value,
                "fresh",
            );
            assert.deepEqual(
                response.cookies.getAll().map((cookie) => cookie.value),
                ["fresh", "part"],
            );
            assert.ok(
                response.cookies
                    .getAll()
                    .every((cookie) => cookie.secure && cookie.httpOnly),
            );
            assert.equal(
                response.headers.get("cache-control"),
                "private, no-store",
            );
        }
        assert.deepEqual(calls, ["claims", "claims", "claims"]);
    }
});

test("auth and API route groups preserve their public URLs", () => {
    for (const file of [
        "app/(auth)/sign-in/page.tsx",
        "app/(auth)/sign-up/page.tsx",
        "app/(auth)/sign-up/check-email/page.tsx",
        "app/(auth)/auth/confirm/route.ts",
        "app/(auth)/oauth/consent/page.tsx",
        "app/(api)/api/mcp/route.ts",
        "app/(api)/api/room-list-viewer/route.ts",
        "app/(api)/.well-known/oauth-authorization-server/route.ts",
        "app/(api)/.well-known/oauth-protected-resource/api/mcp/route.ts",
    ])
        assert.equal(existsSync(path.join(root, file)), true, file);
    assert.equal(existsSync(path.join(root, "app/api/mcp/route.ts")), false);
});

test("Next's matcher bypasses known assets and ingestion while covering app prefetch and POST", async () => {
    const { unstable_doesMiddlewareMatch } =
        await import("next/experimental/testing/server.js");
    const { config } = proxyFixture();
    const matches = (url, headers) =>
        unstable_doesMiddlewareMatch({ config, url, headers });
    for (const url of [
        "/ingest",
        "/ingest/static/recorder.js",
        "/_next/static/chunk.js",
        "/_next/image?url=foo",
        "/favicon-dark.ico",
        "/icon-light.png",
        "/Explosion_7.wav",
    ])
        assert.equal(matches(url), false, url);
    for (const url of [
        "/ingestible",
        "/rooms/hero.png",
        "/favicon.ico/details",
        "/api/mcp",
        "/api/room-list-viewer",
        "/room/offline",
        "/room/edit",
    ]) {
        assert.equal(matches(url, { "next-router-prefetch": "1" }), true, url);
        assert.equal(matches(url, { "next-action": "id" }), true, url);
    }
});
