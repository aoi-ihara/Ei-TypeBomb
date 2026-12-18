const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const origin = "https://etb.example";
const path = "/auth/confirm";
const source = ts.transpileModule(
    readFileSync(
        new URL("../app/(auth)/auth/confirm/route.ts", `file://${__filename}`),
        "utf8",
    ),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;

function load({
    session = { access_token: "verified" },
    error = null,
    grant = true,
} = {}) {
    const calls = [];
    const exports = {};
    class NextResponse extends Response {
        static redirect(url, init) {
            return new NextResponse(null, {
                ...init,
                headers: { ...init.headers, location: url.href },
            });
        }
    }
    vm.runInNewContext(source, {
        exports,
        URL,
        FormData,
        require(id) {
            if (id === "@/lib/server-console") return { serverError() {} };
            if (id === "@/lib/auth/incident-policy") return { isUnexpectedAuthFailure: (error) => error?.status >= 500 };
            if (id === "next/server") return { NextResponse };
            if (id.endsWith("/config/base-url"))
                return { getEtbBaseUrl: () => origin };
            if (id.endsWith("/db/server"))
                return {
                    createClient: async () => ({
                        auth: {
                            verifyOtp: async (params) => {
                                calls.push(["verify", params]);
                                return { data: { session }, error };
                            },
                            exchangeCodeForSession: async (code) => {
                                calls.push(["exchange", code]);
                                return { data: { session }, error };
                            },
                        },
                    }),
                };
            if (id.endsWith("/signup-confirm-state"))
                return {
                    SIGNUP_CONFIRM_PATH: "/sign-up/confirm",
                    SIGNUP_CONFIRM_COOKIE: "etb-signup-confirm",
                    SIGNUP_CONFIRM_MAX_AGE: 900,
                };
            if (id.endsWith("/password-recovery"))
                return {
                    PASSWORD_RESET_PATH: "/sign-in/reset-password",
                    grantPasswordRecovery: async (_auth, token, method) => {
                        calls.push(["grant", token, method]);
                        return grant;
                    },
                };
            throw Error(id);
        },
    });
    const get = (query) =>
        exports.GET({ nextUrl: new URL(origin + path + query) });
    const post = (values, from = origin) => {
        const body = new URLSearchParams(values);
        return exports.POST(
            new Request(origin + path, {
                method: "POST",
                headers: { origin: from },
                body,
            }),
        );
    };
    return { get, post, head: exports.HEAD, calls };
}

test("GET and HEAD never consume email tokens or legacy codes", async () => {
    const { get, head, calls } = load();
    for (const query of [
        "?token_hash=abc&type=recovery",
        "?token_hash=abc&type=email_change",
        "?code=legacy",
    ]) {
        const response = await get(query);
        assert.equal(response.status, 200);
        assert.match(
            await response.text(),
            /<form method="post" action="\/auth\/confirm">/,
        );
        assert.match(response.headers.get("cache-control"), /no-store/);
        assert.equal(response.headers.get("referrer-policy"), "strict-origin");
    }
    for (const query of [
        "?token_hash=abc&type=signup",
        "?code=abc&type=signup",
    ]) {
        const signup = await get(query);
        assert.equal(signup.status, 303);
        assert.equal(
            signup.headers.get("location"),
            origin + "/sign-up/confirm",
        );
        assert.match(
            signup.headers.get("set-cookie"),
            /etb-signup-confirm=(hash|code)\.abc;.*HttpOnly; Secure; SameSite=Lax/,
        );
        assert.equal(signup.headers.get("referrer-policy"), "no-referrer");
    }
    assert.equal((await head()).status, 200);
    assert.equal(calls.length, 0);
});

test("invalid HTML input and cross-origin POST cannot verify tokens", async () => {
    const { get, post, calls } = load();
    assert.equal(
        (await get("?token_hash=%22%3E%3Cscript%3E&type=signup")).status,
        303,
    );
    assert.equal(
        (
            await post(
                { type: "signup", token_hash: "abc" },
                "https://other.example",
            )
        ).status,
        403,
    );
    assert.equal(
        (await post({ type: "signup", token_hash: "abc", code: "legacy" }))
            .status,
        303,
    );
    assert.equal(calls.length, 0);
});

test("email change pending does not require or use an existing session", async () => {
    const pending = load({ session: null });
    const completed = load();
    for (const [fixture, expected] of [
        [pending, "email-pending"],
        [completed, "email-complete"],
    ]) {
        const response = await fixture.post({
            type: "email_change",
            token_hash: "abc",
        });
        assert.equal(response.status, 303);
        assert.equal(
            response.headers.get("location"),
            origin + path + "?result=" + expected,
        );
        assert.equal(fixture.calls.length, 1);
    }
});

test("authentication errors use the matching destination without echoing tokens", async () => {
    const { post, calls } = load({ error: { code: "otp_expired" } });
    for (const [type, destination] of [
        ["email_change", path + "?result=email-error"],
        ["recovery", "/sign-in/reset-password?error=invalid-link"],
        ["email", path + "?result=error"],
    ]) {
        const response = await post({ type, token_hash: "secret" });
        assert.equal(response.headers.get("location"), origin + destination);
    }
    assert.equal(calls.length, 3);
});

test("password recovery still requires a freshly verified recovery proof", async () => {
    const valid = load();
    assert.equal(
        (await valid.post({ type: "recovery", token_hash: "abc" })).headers.get(
            "location",
        ),
        origin + "/sign-in/reset-password?update=true",
    );
    assert.deepEqual(valid.calls[1], ["grant", "verified", "otp"]);
    const rejected = load({ grant: false });
    assert.equal(
        (
            await rejected.post({ type: "recovery", token_hash: "abc" })
        ).headers.get("location"),
        origin + "/sign-in/reset-password?error=invalid-link",
    );
    const signup = load();
    assert.equal(
        (await signup.post({ type: "signup", token_hash: "abc" })).headers.get(
            "location",
        ),
        origin + "/sign-up/confirm",
    );
    assert.equal(signup.calls.length, 0);
    const legacy = load();
    assert.equal(
        (await legacy.post({ type: "recovery", code: "abc" })).headers.get(
            "location",
        ),
        origin + "/sign-in/reset-password?update=true",
    );
    assert.deepEqual(legacy.calls[1], ["grant", "verified", "recovery"]);
});

test("missing session is not treated as successful signup or recovery", async () => {
    const { post } = load({ session: null });
    assert.equal(
        (await post({ type: "signup", token_hash: "abc" })).headers.get(
            "location",
        ),
        origin + "/sign-up/confirm",
    );
    assert.equal(
        (await post({ type: "recovery", token_hash: "abc" })).headers.get(
            "location",
        ),
        origin + "/sign-in/reset-password?error=invalid-link",
    );
});
