import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { isUnexpectedAuthFailure } from "../lib/auth/incident-policy";
import { getEtbBaseUrl, getEtbMetadataOrigin } from "../lib/config/base-url";
import { createClientIncidentReporter } from "../lib/analytics/client-incidents";
import {
    buildIncidentEvent,
    incidentCode,
    incidentHttpStatus,
    incidentSource,
    sendIncident,
} from "../../backend/shared/incident-reporting";

const incident = {
    service: "mcp-oauth" as const,
    stage: "interaction",
    code: "MCP_STORAGE_DECRYPTION_FAILED",
};

test("captures a personless exception with a stable fingerprint and no raw secrets", () => {
    const a = buildIncidentEvent(
        {
            token: "test-token",
            environment: "production",
            commit: "a".repeat(40),
        },
        incident,
    );
    const b = buildIncidentEvent(
        { environment: "preview", commit: "b".repeat(40) },
        incident,
    );
    assert.equal(a.event, "$exception");
    assert.equal(a.properties.$process_person_profile, false);
    const redeployed = buildIncidentEvent(
        { environment: "production", commit: "b".repeat(40) },
        incident,
    );
    assert.equal(
        a.properties.$exception_fingerprint,
        redeployed.properties.$exception_fingerprint,
    );
    assert.notEqual(
        a.properties.$exception_fingerprint,
        b.properties.$exception_fingerprint,
    );
    assert.equal(a.properties.git_commit, "a".repeat(40));
    assert.equal(
        incidentCode(
            Object.assign(new Error("postgres://secret"), {
                code: "PRIVATE_SECRET",
            }),
        ),
        "operation_failed",
    );
    assert.equal(
        incidentCode(
            Object.assign(new Error("secret"), {
                code: "MCP_STORAGE_DECRYPTION_FAILED",
            }),
        ),
        incident.code,
    );
    assert.equal(
        incidentSource(
            "Error: secret\n    at fn (/home/private/project/route.ts:12:3)",
        ),
        "route.ts:12",
    );
    assert.ok(!JSON.stringify(a.properties).includes("test-token"));
});

test("sends to capture endpoint, skips missing configuration and tolerates failure", async () => {
    let calls = 0;
    const transport: typeof fetch = async (url, init) => {
        calls++;
        assert.equal(url, "https://us.i.posthog.com/i/v0/e/");
        assert.equal(JSON.parse(String(init?.body)).event, "$exception");
        assert.ok(init?.signal);
        return new Response(null, { status: 200 });
    };
    assert.equal(await sendIncident({}, incident, transport), false);
    assert.equal(
        await sendIncident(
            { token: "test", environment: "test" },
            incident,
            transport,
        ),
        false,
    );
    assert.equal(
        await sendIncident({ token: "test" }, incident, transport),
        true,
    );
    assert.equal(calls, 1);
    assert.equal(
        await sendIncident({ token: "test" }, incident, async () => {
            throw new Error("secret");
        }),
        false,
    );
    assert.equal(
        await sendIncident(
            { token: "test" },
            incident,
            async () => new Response(null, { status: 503 }),
        ),
        false,
    );
});

test("Node incident wrappers do not collapse independent call sites into a single issue", () => {
    const stack = (file: string, line: number) =>
        [
            "Error",
            "    at reportNodeIncident (/app/backend/server/src/lib/incidents.ts:9:76)",
            "    at logError (/app/backend/server/src/lib/console.ts:302:9)",
            `    at operation (/app/backend/server/src/${file}:${line}:5)`,
        ].join("\n");
    const first = incidentSource(stack("index.ts", 1102));
    const second = incidentSource(stack("get.ts", 42));
    assert.equal(first, "index.ts:1102");
    assert.equal(second, "get.ts:42");
    assert.equal(incidentSource(stack("index.ts", 1102)), first);
    const fingerprint = (source: string) =>
        buildIncidentEvent(
            {},
            {
                service: "node-server",
                stage: "operation",
                code: "operation_failed",
                source,
            },
        ).properties.$exception_fingerprint;
    assert.notEqual(fingerprint(first), fingerprint(second));
    assert.equal(
        incidentSource(
            "Error\n    at reportNodeIncident (C:\\app\\dist\\incidents.js:9:1)\n    at start (C:\\app\\dist\\index.js:12:1)",
        ),
        "index.js:12",
    );
});

test("web fingerprints ignore build chunks but separate operations, codes and environments", () => {
    const make = (
        source: string,
        operation?: string,
        environment = "production",
        code = "AuthRetryableFetchError",
    ) =>
        buildIncidentEvent(
            { environment },
            { service: "web", stage: "auth", code, source, operation },
        ).properties;
    const a = make("frontend_lib_a._.js:1", "auth.get_user");
    const b = make("frontend_lib_b._.js:99", "auth.get_user");
    assert.equal(a.$exception_fingerprint, b.$exception_fingerprint);
    assert.notEqual(a.source, b.source);
    assert.equal(a.operation, "auth.get_user");
    assert.notEqual(
        a.$exception_fingerprint,
        make(a.source, "auth.get_session").$exception_fingerprint,
    );
    assert.notEqual(
        a.$exception_fingerprint,
        make(a.source, "auth.get_user", "development").$exception_fingerprint,
    );
    assert.notEqual(
        a.$exception_fingerprint,
        make(a.source, "auth.get_user", "production", "AuthApiError")
            .$exception_fingerprint,
    );
    assert.equal(
        make("chunk1.js:1").$exception_fingerprint,
        make("chunk2.js:2").$exception_fingerprint,
    );
});

test("auth and database errors expose only allowlisted codes and bounded status", () => {
    const err = Object.assign(new Error("secret-token"), {
        name: "AuthApiError",
        code: "refresh_token_not_found",
        status: 400,
    });
    assert.equal(incidentCode(err), "refresh_token_not_found");
    assert.equal(
        incidentCode({ name: "AuthRetryableFetchError", status: 503 }),
        "AuthRetryableFetchError",
    );
    assert.equal(
        incidentCode({ code: "23514", message: "private row" }),
        "23514",
    );
    for (const code of [
        "PGRST116",
        "PGRST204",
        "PGRST301",
        "42703",
        "22P02",
        "08006",
    ]) {
        assert.equal(
            incidentCode({
                code,
                message: "private row",
                details: "secret",
                hint: null,
            }),
            code,
        );
    }
    assert.equal(
        incidentCode({ name: "AuthApiError", code: "unknown-secret" }),
        "AuthApiError",
    );
    assert.equal(
        incidentCode({ name: "unknown-secret", code: "unknown-secret" }),
        "operation_failed",
    );
    assert.equal(incidentHttpStatus(err), 400);
    assert.equal(incidentHttpStatus({ status: 503 }), 503);
    for (const status of [200, 600, "503", 401.5, NaN])
        assert.equal(incidentHttpStatus({ status }), undefined);
    const event = buildIncidentEvent(
        { environment: "production" },
        {
            service: "web",
            stage: "auth",
            operation: "auth.get_user",
            code: incidentCode(err),
            status: incidentHttpStatus(err),
        },
    );
    assert.equal(event.properties.http_status, 400);
    assert.ok(!JSON.stringify(event.properties).includes("secret-token"));
});

test("handled browser failures are personless, safe, throttled and best effort", () => {
    const payloads: string[] = [];
    let now = 1_000;
    const transport: typeof fetch = async (url, init) => {
        assert.equal(url, "/ingest/i/v0/e/");
        assert.equal(init?.credentials, "omit");
        assert.equal(init?.referrerPolicy, "no-referrer");
        payloads.push(String(init?.body));
        throw Error("telemetry unavailable");
    };
    const report = createClientIncidentReporter({
        token: "test",
        endpoint: "/ingest/i/v0/e/",
        environment: "preview",
        transport,
        now: () => now,
    });
    const error = new TypeError("private-url and user data");
    report("room.save_request", error);
    report("room.save_request", error);
    report("learning.exit_flush", error);
    assert.equal(payloads.length, 2);
    const event = JSON.parse(payloads[0]);
    assert.equal(event.event, "$exception");
    assert.equal(event.properties.$process_person_profile, false);
    assert.equal(event.properties.operation, "room.save_request");
    assert.equal(event.properties.error_code, "TypeError");
    assert.equal(event.properties.environment, "preview");
    assert.ok(!payloads[0].includes("private-url"));
    now += 60_000;
    report("room.save_request", error);
    assert.equal(payloads.length, 3);
    report("browser.uncaught", error, false);
    assert.equal(
        JSON.parse(payloads[3]).properties.$exception_list[0].mechanism.handled,
        false,
    );
});

test("operational auth failures are distinguished from ordinary denials and limits", () => {
    for (const error of [
        { code: "invalid_credentials", status: 400 },
        { code: "otp_expired", status: 403 },
        { name: "AuthSessionMissingError" },
        { code: "over_email_send_rate_limit", status: 429 },
    ])
        assert.equal(isUnexpectedAuthFailure(error), false);
    for (const error of [
        { status: 503 },
        { status: 0 },
        { name: "AuthRetryableFetchError" },
        { code: "unexpected_failure" },
    ])
        assert.equal(isUnexpectedAuthFailure(error), true);
});

test("operational impact is serialized without accepting arbitrary fallback labels", () => {
    const incident = {
        service: "web" as const,
        stage: "browser",
        code: "QuotaExceededError",
        operation: "learning.storage_write",
        outcome: "degraded" as const,
        fallback: "volatile_memory" as const,
        retryable: true,
    };
    const props = buildIncidentEvent({}, incident).properties;
    assert.equal(props.outcome, "degraded");
    assert.equal(props.fallback, "volatile_memory");
    assert.equal(props.retryable, true);
    const invalid = buildIncidentEvent(
        {},
        {
            ...incident,
            fallback: "private-data" as typeof incident.fallback,
        },
    ).properties;
    assert.equal(invalid.fallback, undefined);
});

test("unconfigured metadata can build while authentication still requires a trusted origin", () => {
    const original = process.env.ETB_PUBLIC_URL;
    try {
        delete process.env.ETB_PUBLIC_URL;
        assert.equal(getEtbMetadataOrigin(), undefined);
        assert.throws(getEtbBaseUrl, /ETB_PUBLIC_URL is required/);
        process.env.ETB_PUBLIC_URL = "https://ei-typebomb.com";
        assert.equal(getEtbMetadataOrigin(), "https://ei-typebomb.com");
        process.env.ETB_PUBLIC_URL = "http://example.com/path";
        assert.throws(getEtbMetadataOrigin, /HTTPS origin/);
    } finally {
        if (original === undefined) delete process.env.ETB_PUBLIC_URL;
        else process.env.ETB_PUBLIC_URL = original;
    }
});

test("every web DB error call site reports a fixed, unique operation label", () => {
    const root = new URL("../lib/", import.meta.url);
    const files = readdirSync(root, {
        recursive: true,
        encoding: "utf8",
    }).filter((file) => /\.tsx?$/.test(file));
    const operations: string[] = [];
    for (const file of files) {
        const source = readFileSync(new URL(file, root), "utf8");
        for (const [call] of source.matchAll(
            /serverError\(((?:[^()]|\([^()]*\))*)\)/g,
        )) {
            if (!/,\s*"DB"/.test(call)) continue;
            const operation = call.match(
                /,\s*"DB",\s*"([a-z0-9_.]+)"\s*(?:,|\))/,
            )?.[1];
            assert.ok(operation, `${file}: ${call}`);
            operations.push(operation);
        }
    }
    assert.ok(operations.length >= 15);
    assert.equal(new Set(operations).size, operations.length);
    const event = (operation: string) =>
        buildIncidentEvent(
            { environment: "preview" },
            {
                service: "web",
                stage: "db",
                code: incidentCode({ code: "PGRST204" }),
                operation,
            },
        ).properties;
    assert.equal(event("room.page_data_by_link").error_code, "PGRST204");
    assert.notEqual(
        event("room.page_data_by_link").$exception_fingerprint,
        event("room.status").$exception_fingerprint,
    );
});
