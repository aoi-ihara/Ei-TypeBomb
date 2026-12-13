import { JWT_CONFIG_CODES } from "../../../../shared/jwtKeys";

/** Dashboard-only event history. Persistent logging remains per occurrence. */
export type ConsoleActivity = {
    context: string;
    message: string;
    at: number;
    count?: number;
    diagnosticId?: string;
};

/** Merge adjacent equal events before applying the history limit. The newest
 * timestamp and diagnostic ID identify the most recent occurrence. */
export function appendActivity(
    events: ConsoleActivity[],
    event: ConsoleActivity,
    limit: number,
): void {
    const last = events[events.length - 1];
    if (
        last &&
        last.context === event.context &&
        last.message === event.message
    ) {
        events[events.length - 1] = {
            ...event,
            count: (last.count ?? 1) + (event.count ?? 1),
        };
    } else {
        events.push(event);
    }
    if (events.length > limit) events.splice(0, events.length - limit);
}

const phases = new Set([
    "room_token",
    "session_token",
    "room_access",
    "room_issue",
    "session_issue",
]);
const operations = new Set([
    "route",
    "report",
    "leave",
    "socket",
    "credentials",
    "issue",
]);
const codes = new Set([
    ...JWT_CONFIG_CODES,
    "JWT_MISSING",
    "JWT_EXPIRED",
    "JWT_INVALID_SIGNATURE",
    "JWT_UNKNOWN_KID",
    "JWT_INVALID_ISSUER",
    "JWT_INVALID_AUDIENCE",
    "JWT_INVALID_CLAIMS",
    "JWT_INVALID_FORMAT",
    "JWT_VERIFICATION_FAILED",
    "JWT_CONFIG_INVALID",
    "JWT_ISSUE_FAILED",
    "ROOM_ACCESS_DENIED",
    "ROOM_ACCESS_HTTP_ERROR",
    "ROOM_ACCESS_UNAVAILABLE",
    "ROOM_ACCESS_CONFIG_INVALID",
]);
const upstreamCodes = new Set([
    "PGRST000",
    "PGRST001",
    "PGRST002",
    "PGRST003",
    "PGRST204",
    "PGRST205",
    "PGRST301",
    "PGRST302",
    "PGRST303",
    "42501",
    "42P01",
    "57014",
    "53300",
    "unknown",
]);

/** Render only known fields from the server-generated auth diagnostic. Never
 * interpolate arbitrary metadata, raw errors or credentials. */
export function authFailureActivity(
    record: Record<string, unknown>,
    at: number,
): ConsoleActivity {
    const known = (value: unknown, allowed: Set<string>) =>
        typeof value === "string" && allowed.has(value) ? value : undefined;
    const code = known(record.diagnosticCode, codes) ?? "AUTH_FAILED";
    const phase = known(record.phase, phases);
    const operation = known(record.operation, operations);
    const status =
        typeof record.upstreamStatus === "number" &&
        Number.isInteger(record.upstreamStatus) &&
        record.upstreamStatus >= 100 &&
        record.upstreamStatus <= 599
            ? `HTTP ${record.upstreamStatus}`
            : undefined;
    const upstream = known(record.upstreamCode, upstreamCodes);
    const diagnosticId =
        typeof record.diagnosticId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            record.diagnosticId,
        )
            ? record.diagnosticId
            : undefined;
    return {
        context: "ERROR",
        at,
        diagnosticId,
        message: [code, phase, operation, status, upstream]
            .filter(Boolean)
            .join(" · "),
    };
}
