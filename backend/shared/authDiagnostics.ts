/** Authentication diagnostics shared by Node, Workers and the web server.
 * Never retain raw JOSE errors, claims, credentials or upstream messages.
 */
import { JwtConfigError, type JwtConfigCode } from "./jwtKeys";

export type AuthPhase =
    | "room_token"
    | "session_token"
    | "room_access"
    | "room_issue"
    | "session_issue";
export type AuthCode =
    | "JWT_MISSING"
    | "JWT_EXPIRED"
    | "JWT_INVALID_SIGNATURE"
    | "JWT_UNKNOWN_KID"
    | "JWT_INVALID_ISSUER"
    | "JWT_INVALID_AUDIENCE"
    | "JWT_INVALID_CLAIMS"
    | "JWT_INVALID_FORMAT"
    | "JWT_VERIFICATION_FAILED"
    | "JWT_CONFIG_INVALID"
    | JwtConfigCode
    | "JWT_ISSUE_FAILED"
    | "ROOM_ACCESS_DENIED"
    | "ROOM_ACCESS_HTTP_ERROR"
    | "ROOM_ACCESS_UNAVAILABLE"
    | "ROOM_ACCESS_CONFIG_INVALID";

export class AuthDiagnosticError extends Error {
    constructor(
        readonly phase: AuthPhase,
        readonly diagnosticCode: AuthCode,
        message: string = diagnosticCode,
        readonly upstreamStatus?: number,
        readonly upstreamCode?: string,
    ) {
        super(message);
        this.name = "AuthDiagnosticError";
    }
}

/** Preserve typed configuration failures, but never raw parser or crypto messages. */
export function jwtConfigDiagnostic(
    error: unknown,
    phase: AuthPhase,
    fallback: JwtConfigCode = "JWT_CONFIG_PUBLIC_IMPORT_FAILED",
): AuthDiagnosticError {
    return new AuthDiagnosticError(
        phase,
        error instanceof JwtConfigError ? error.diagnosticCode : fallback,
    );
}

/** Temporary upstream access failures must not terminate socket recovery. */
export function isRetryableAuthFailure(error: AuthDiagnosticError): boolean {
    return (
        error.phase === "room_access" &&
        (error.diagnosticCode === "ROOM_ACCESS_UNAVAILABLE" ||
            (error.diagnosticCode === "ROOM_ACCESS_HTTP_ERROR" &&
                error.upstreamStatus !== undefined &&
                error.upstreamStatus >= 500 &&
                error.upstreamStatus < 600))
    );
}

/** Operational failures are distinct from rejected credentials and stale sessions. */
export function isOperationalAuthDiagnostic(error: AuthDiagnosticError): boolean {
    return error.diagnosticCode.startsWith("JWT_CONFIG_") ||
        error.diagnosticCode === "JWT_ISSUE_FAILED" ||
        error.diagnosticCode === "ROOM_ACCESS_CONFIG_INVALID" ||
        isRetryableAuthFailure(error);
}

/** Only fixed error codes/claim names and locally generated policy messages
 * are used; the original error object is deliberately discarded. */
export function jwtDiagnostic(
    error: unknown,
    phase: AuthPhase,
): AuthDiagnosticError {
    if (error instanceof AuthDiagnosticError) return error;
    if (error instanceof JwtConfigError)
        return jwtConfigDiagnostic(error, phase);
    const value = error as { code?: unknown; claim?: unknown } | null;
    let code: AuthCode = "JWT_VERIFICATION_FAILED";
    switch (value?.code) {
        case "ERR_JWT_EXPIRED":
            code = "JWT_EXPIRED";
            break;
        case "ERR_JWS_SIGNATURE_VERIFICATION_FAILED":
            code = "JWT_INVALID_SIGNATURE";
            break;
        case "ERR_JWT_CLAIM_VALIDATION_FAILED":
            code =
                value.claim === "iss"
                    ? "JWT_INVALID_ISSUER"
                    : value.claim === "aud"
                      ? "JWT_INVALID_AUDIENCE"
                      : "JWT_INVALID_CLAIMS";
            break;
        case "ERR_JWS_INVALID":
        case "ERR_JWT_INVALID":
        case "ERR_JOSE_ALG_NOT_ALLOWED":
            code = "JWT_INVALID_FORMAT";
            break;
        default:
            if (error instanceof Error) {
                if (
                    error.message === "Unexpected JWT key ID" ||
                    error.message === "Unexpected session JWT key"
                )
                    code = "JWT_UNKNOWN_KID";
                else if (
                    [
                        "Invalid JWT role",
                        "Invalid room ID",
                        "Invalid session role",
                        "Session belongs to another room",
                        "Invalid client session ID",
                    ].includes(error.message)
                )
                    code = "JWT_INVALID_CLAIMS";
            }
    }
    return new AuthDiagnosticError(phase, code);
}

/** Public response keeps the existing AUTH_FAILED contract. Detailed codes
 * and upstream status are confined to trusted server logs. */
export function reportAuthDiagnostic(
    error: AuthDiagnosticError,
    runtime: "node" | "worker" | "web",
    operation:
        "route" | "report" | "leave" | "socket" | "credentials" | "issue",
    log: (record: Record<string, unknown>) => void = (record) =>
        console.error(JSON.stringify(record)),
) {
    const diagnosticId = crypto.randomUUID();
    log({
        level: "warn",
        event: "authentication_failed",
        runtime,
        operation,
        diagnosticId,
        phase: error.phase,
        diagnosticCode: error.diagnosticCode,
        ...(error.upstreamStatus === undefined
            ? {}
            : { upstreamStatus: error.upstreamStatus }),
        ...(error.upstreamCode === undefined
            ? {}
            : { upstreamCode: error.upstreamCode }),
    });
    return { code: "AUTH_FAILED", diagnosticId, phase: error.phase };
}
