import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { buildIncidentEvent, incidentCode, incidentHttpStatus, incidentSource, sendIncident } from "../../backend/shared/incident-reporting";

const incident = { service: "mcp-oauth" as const, stage: "interaction", code: "MCP_STORAGE_DECRYPTION_FAILED" };

test("captures a personless exception with a stable fingerprint and no raw secrets", () => {
    const a = buildIncidentEvent({ token: "test-token", environment: "production", commit: "a".repeat(40) }, incident);
    const b = buildIncidentEvent({ environment: "preview", commit: "b".repeat(40) }, incident);
    assert.equal(a.event, "$exception");
    assert.equal(a.properties.$process_person_profile, false);
    const redeployed = buildIncidentEvent({ environment: "production", commit: "b".repeat(40) }, incident);
    assert.equal(a.properties.$exception_fingerprint, redeployed.properties.$exception_fingerprint);
    assert.notEqual(a.properties.$exception_fingerprint, b.properties.$exception_fingerprint);
    assert.equal(a.properties.git_commit, "a".repeat(40));
    assert.equal(incidentCode(Object.assign(new Error("postgres://secret"), { code: "PRIVATE_SECRET" })), "operation_failed");
    assert.equal(incidentCode(Object.assign(new Error("secret"), { code: "MCP_STORAGE_DECRYPTION_FAILED" })), incident.code);
    assert.equal(incidentSource("Error: secret\n    at fn (/home/private/project/route.ts:12:3)"), "route.ts:12");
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
    assert.equal(await sendIncident({ token: "test", environment: "test" }, incident, transport), false);
    assert.equal(await sendIncident({ token: "test" }, incident, transport), true);
    assert.equal(calls, 1);
    assert.equal(await sendIncident({ token: "test" }, incident, async () => { throw new Error("secret"); }), false);
    assert.equal(await sendIncident({ token: "test" }, incident, async () => new Response(null, { status: 503 })), false);
});

test("Node incident wrappers do not collapse independent call sites into a single issue", () => {
    const stack = (file: string, line: number) => [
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
    const fingerprint = (source: string) => buildIncidentEvent({}, {
        service: "node-server", stage: "operation", code: "operation_failed", source,
    }).properties.$exception_fingerprint;
    assert.notEqual(fingerprint(first), fingerprint(second));
    assert.equal(incidentSource("Error\n    at reportNodeIncident (C:\\app\\dist\\incidents.js:9:1)\n    at start (C:\\app\\dist\\index.js:12:1)"), "index.js:12");
});

test("web fingerprints ignore build chunks but separate operations, codes and environments", () => {
    const make = (source: string, operation?: string, environment = "production", code = "AuthRetryableFetchError") =>
        buildIncidentEvent({ environment }, { service: "web", stage: "auth", code, source, operation }).properties;
    const a = make("frontend_lib_a._.js:1", "auth.get_user");
    const b = make("frontend_lib_b._.js:99", "auth.get_user");
    assert.equal(a.$exception_fingerprint, b.$exception_fingerprint);
    assert.notEqual(a.source, b.source);
    assert.equal(a.operation, "auth.get_user");
    assert.notEqual(a.$exception_fingerprint, make(a.source, "auth.get_session").$exception_fingerprint);
    assert.notEqual(a.$exception_fingerprint, make(a.source, "auth.get_user", "development").$exception_fingerprint);
    assert.notEqual(a.$exception_fingerprint, make(a.source, "auth.get_user", "production", "AuthApiError").$exception_fingerprint);
    assert.equal(make("chunk1.js:1").$exception_fingerprint, make("chunk2.js:2").$exception_fingerprint);
});

test("auth and database errors expose only allowlisted codes and bounded status", () => {
    const err = Object.assign(new Error("secret-token"), { name: "AuthApiError", code: "refresh_token_not_found", status: 400 });
    assert.equal(incidentCode(err), "refresh_token_not_found");
    assert.equal(incidentCode({ name: "AuthRetryableFetchError", status: 503 }), "AuthRetryableFetchError");
    assert.equal(incidentCode({ code: "23514", message: "private row" }), "23514");
    for (const code of ["PGRST116", "PGRST204", "PGRST301", "42703", "22P02", "08006"])
        assert.equal(incidentCode({ code, message: "private row", details: "secret", hint: null }), code);
    assert.equal(incidentCode({ name: "AuthApiError", code: "unknown-secret" }), "AuthApiError");
    assert.equal(incidentCode({ name: "unknown-secret", code: "unknown-secret" }), "operation_failed");
    assert.equal(incidentHttpStatus(err), 400);
    assert.equal(incidentHttpStatus({ status: 503 }), 503);
    for (const status of [200, 600, "503", 401.5, NaN]) assert.equal(incidentHttpStatus({ status }), undefined);
    const event = buildIncidentEvent({ environment: "production" }, {
        service: "web", stage: "auth", operation: "auth.get_user", code: incidentCode(err), status: incidentHttpStatus(err),
    });
    assert.equal(event.properties.http_status, 400);
    assert.ok(!JSON.stringify(event.properties).includes("secret-token"));
});

test("every web DB error call site reports a fixed, unique operation label", () => {
    const root = new URL("../lib/", import.meta.url);
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file));
    const operations: string[] = [];
    for (const file of files) {
        const source = readFileSync(new URL(file, root), "utf8");
        for (const [call] of source.matchAll(/serverError\(((?:[^()]|\([^()]*\))*)\)/g)) {
            if (!/,\s*"DB"/.test(call)) continue;
            const operation = call.match(/,\s*"DB",\s*"([a-z0-9_.]+)",?\s*\)$/)?.[1];
            assert.ok(operation, `${file}: ${call}`);
            operations.push(operation);
        }
    }
    assert.ok(operations.length >= 15);
    assert.equal(new Set(operations).size, operations.length);
    const event = (operation: string) => buildIncidentEvent({ environment: "preview" }, {
        service: "web", stage: "db", code: incidentCode({ code: "PGRST204" }), operation,
    }).properties;
    assert.equal(event("room.page_data_by_link").error_code, "PGRST204");
    assert.notEqual(event("room.page_data_by_link").$exception_fingerprint, event("room.status").$exception_fingerprint);
});
