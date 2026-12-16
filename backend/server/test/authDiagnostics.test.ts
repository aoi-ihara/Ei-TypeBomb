import assert from "node:assert/strict";
import test from "node:test";
import {
    AuthDiagnosticError,
    isRetryableAuthFailure,
    isOperationalAuthDiagnostic,
    jwtDiagnostic,
    jwtConfigDiagnostic,
    reportAuthDiagnostic,
} from "../../shared/authDiagnostics";
import {
    connectionErrorDetails,
    isTerminalConnectionError,
} from "../../../frontend/lib/room/connectionLogger";
import { canReadPlayableRoom } from "../../shared/roomAccess";

test("JOSE failures use fixed diagnostic codes without leaking claims or messages", () => {
    for (const [error, expected] of [
        [{ code: "ERR_JWT_EXPIRED", message: "secret" }, "JWT_EXPIRED"],
        [
            {
                code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
                message: "secret",
            },
            "JWT_INVALID_SIGNATURE",
        ],
        [
            { code: "ERR_JWT_CLAIM_VALIDATION_FAILED", claim: "iss" },
            "JWT_INVALID_ISSUER",
        ],
        [
            { code: "ERR_JWT_CLAIM_VALIDATION_FAILED", claim: "aud" },
            "JWT_INVALID_AUDIENCE",
        ],
        [new Error("Unexpected JWT key ID"), "JWT_UNKNOWN_KID"],
        [new Error("Bearer secret"), "JWT_VERIFICATION_FAILED"],
    ] as const) {
        const failure = jwtDiagnostic(error, "room_token");
        assert.equal(failure.diagnosticCode, expected);
        assert.doesNotMatch(JSON.stringify(failure), /secret/);
    }
});

test("diagnostic ID correlates browser and server without exposing detailed cause", () => {
    const records: Record<string, unknown>[] = [];
    const packet = reportAuthDiagnostic(
        new AuthDiagnosticError(
            "room_access",
            "ROOM_ACCESS_HTTP_ERROR",
            "private message",
            401,
            "PGRST301",
        ),
        "node",
        "route",
        (record) => records.push(record),
    );
    assert.equal(packet.code, "AUTH_FAILED");
    assert.equal(records[0].diagnosticId, packet.diagnosticId);
    assert.equal(records[0].upstreamStatus, 401);
    assert.equal(records[0].upstreamCode, "PGRST301");
    assert.equal(records[0].diagnosticCode, "ROOM_ACCESS_HTTP_ERROR");
    assert.deepEqual(connectionErrorDetails(packet), packet);
    assert.doesNotMatch(JSON.stringify([packet, records]), /private message/);
    assert.deepEqual(
        connectionErrorDetails({
            diagnosticId: "Bearer secret",
            phase: "private",
        }),
        {},
    );
});

test("Supabase HTTP rejection and network failure retain distinct safe diagnostics", async () => {
    const original = globalThis.fetch;
    const env = {
        ETB_API_SUPABASE_URL: "https://example.com",
        ETB_API_SUPABASE_PUBLISHABLE: "key",
    };
    try {
        globalThis.fetch = async () =>
            new Response(
                JSON.stringify({ code: "PGRST301", message: "secret" }),
                { status: 401 },
            );
        await assert.rejects(canReadPlayableRoom("room", "token", env), {
            phase: "room_access",
            diagnosticCode: "ROOM_ACCESS_HTTP_ERROR",
            upstreamStatus: 401,
            upstreamCode: "PGRST301",
        });
        globalThis.fetch = async () => {
            throw new Error("Bearer secret");
        };
        await assert.rejects(canReadPlayableRoom("room", "token", env), {
            phase: "room_access",
            diagnosticCode: "ROOM_ACCESS_UNAVAILABLE",
        });
    } finally {
        globalThis.fetch = original;
    }
});

test("temporary access failures remain retryable without weakening authorization", () => {
    const cases: Array<[AuthDiagnosticError, boolean]> = [
        [
            new AuthDiagnosticError("room_access", "ROOM_ACCESS_UNAVAILABLE"),
            true,
        ],
        [
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_HTTP_ERROR",
                undefined,
                503,
            ),
            true,
        ],
        [
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_HTTP_ERROR",
                undefined,
                500,
            ),
            true,
        ],
        [
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_HTTP_ERROR",
                undefined,
                401,
            ),
            false,
        ],
        [
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_HTTP_ERROR",
                undefined,
                403,
            ),
            false,
        ],
        [new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED"), false],
        [
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_CONFIG_INVALID",
            ),
            false,
        ],
        [new AuthDiagnosticError("room_token", "JWT_INVALID_SIGNATURE"), false],
        [new AuthDiagnosticError("session_token", "JWT_MISSING"), false],
    ];
    for (const [failure, expected] of cases) {
        const retryable = isRetryableAuthFailure(failure);
        assert.equal(retryable, expected);
        assert.equal(
            isTerminalConnectionError({ code: "AUTH_FAILED", retryable }),
            !expected,
        );
    }
    assert.equal(isTerminalConnectionError({ code: "AUTH_FAILED" }), true);
    assert.equal(
        isTerminalConnectionError({ code: "OTHER", retryable: false }),
        true,
    );
});

import {
    parseEtbJwk,
    readPublicJwtConfig,
    assertMatchingJwtKeys,
    type JwtConfigCode,
} from "../../shared/jwtKeys";

test("configuration failures retain actionable fixed codes and never include credentials", () => {
    const coordinate = "A".repeat(43);
    const publicKey = {
        kty: "EC",
        crv: "P-256",
        x: coordinate,
        y: coordinate,
        kid: "preview-kid",
    };
    const privateKey = { ...publicKey, d: coordinate };
    const raw = JSON.stringify(publicKey);
    const cases: Array<[() => unknown, JwtConfigCode]> = [
        [
            () => readPublicJwtConfig(raw, "production-kid"),
            "JWT_CONFIG_KID_MISMATCH",
        ],
        [() => readPublicJwtConfig(undefined), "JWT_CONFIG_PUBLIC_KEY_MISSING"],
        [
            () => parseEtbJwk(undefined, "private"),
            "JWT_CONFIG_PRIVATE_KEY_MISSING",
        ],
        [
            () => readPublicJwtConfig("{secret"),
            "JWT_CONFIG_PUBLIC_JSON_INVALID",
        ],
        [
            () => parseEtbJwk("{secret", "private"),
            "JWT_CONFIG_PRIVATE_JSON_INVALID",
        ],
        [
            () =>
                readPublicJwtConfig(
                    JSON.stringify({ ...publicKey, crv: "P-384" }),
                ),
            "JWT_CONFIG_INVALID_CURVE",
        ],
        [
            () =>
                readPublicJwtConfig(
                    JSON.stringify({ ...publicKey, key_ops: ["sign"] }),
                ),
            "JWT_CONFIG_INVALID_KEY_OPS",
        ],
        [
            () => readPublicJwtConfig(JSON.stringify(privateKey)),
            "JWT_CONFIG_PUBLIC_CONTAINS_PRIVATE",
        ],
        [
            () =>
                assertMatchingJwtKeys(
                    parseEtbJwk(
                        JSON.stringify({ ...privateKey, kid: "other" }),
                        "private",
                    ),
                    readPublicJwtConfig(raw).jwk,
                    publicKey.kid,
                ),
            "JWT_CONFIG_PRIVATE_KID_MISMATCH",
        ],
        [
            () =>
                assertMatchingJwtKeys(
                    parseEtbJwk(
                        JSON.stringify({ ...privateKey, x: "B".repeat(43) }),
                        "private",
                    ),
                    readPublicJwtConfig(raw).jwk,
                    publicKey.kid,
                ),
            "JWT_CONFIG_KEY_PAIR_MISMATCH",
        ],
    ];
    for (const [action, code] of cases) {
        assert.throws(action, (error: unknown) => {
            const diagnostic = jwtConfigDiagnostic(error, "room_issue");
            assert.equal(diagnostic.diagnosticCode, code);
            const records: Record<string, unknown>[] = [];
            const packet = reportAuthDiagnostic(
                diagnostic,
                "web",
                "issue",
                (record) => records.push(record),
            );
            assert.equal(records[0].diagnosticCode, code);
            assert.deepEqual(Object.keys(packet).sort(), [
                "code",
                "diagnosticId",
                "phase",
            ]);
            assert.doesNotMatch(
                JSON.stringify([diagnostic, records, packet]),
                /secret|preview-kid|production-kid|AAAA/,
            );
            return true;
        });
    }
    assert.equal(
        jwtConfigDiagnostic(
            new Error("secret"),
            "room_issue",
            "JWT_CONFIG_PRIVATE_IMPORT_FAILED",
        ).diagnosticCode,
        "JWT_CONFIG_PRIVATE_IMPORT_FAILED",
    );
    assert.equal(
        jwtConfigDiagnostic(new Error("secret"), "room_token").diagnosticCode,
        "JWT_CONFIG_PUBLIC_IMPORT_FAILED",
    );
    assert.equal(readPublicJwtConfig(raw).kid, "preview-kid");
});

test("only operational auth failures enter error tracking", () => {
    assert.equal(
        isOperationalAuthDiagnostic(
            new AuthDiagnosticError("room_token", "JWT_EXPIRED"),
        ),
        false,
    );
    assert.equal(
        isOperationalAuthDiagnostic(
            new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED"),
        ),
        false,
    );
    assert.equal(
        isOperationalAuthDiagnostic(
            new AuthDiagnosticError(
                "room_token",
                "JWT_CONFIG_PUBLIC_KEY_MISSING",
            ),
        ),
        true,
    );
    assert.equal(
        isOperationalAuthDiagnostic(
            new AuthDiagnosticError(
                "room_access",
                "ROOM_ACCESS_HTTP_ERROR",
                undefined,
                503,
            ),
        ),
        true,
    );
});
