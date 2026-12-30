import {
    buildIncidentEvent,
    incidentCode,
    type IncidentImpact,
} from "../../../backend/shared/incident-reporting";

type ClientOperation =
    | "browser.uncaught"
    | "browser.unhandled_rejection"
    | "room.save_request"
    | "learning.exit_flush"
    | "learning.storage_write"
    | "learning.storage_read"
    | "learning.storage_corrupt"
    | "learning.sync_request"
    | "learning.memory_load_request"
    | "learning.auth_subscription"
    | "room.editor_refresh"
    | "room.update_request"
    | "room.delete_request"
    | "room.visibility_request"
    | "room.create_request"
    | "room.viewer_request"
    | "room.mastery_request"
    | "room.authorize_request"
    | "room.semantic_search_request"
    | "room.export"
    | "ai.usage_request"
    | "ai.generate_request"
    | "account.request"
    | "account.profile_request"
    | "account.signout_request"
    | "oauth.list_request"
    | "oauth.revoke_request"
    | "settings.read"
    | "settings.write"
    | "connection.credentials";

type ReporterOptions = {
    token: string;
    endpoint: string;
    environment: string;
    transport: typeof fetch;
    now?: () => number;
};

export function createClientIncidentReporter({
    token,
    endpoint,
    environment,
    transport,
    now = Date.now,
}: ReporterOptions) {
    const recent = new Map<string, number>();
    return (
        operation: ClientOperation,
        error: unknown,
        handled = true,
        impact?: IncidentImpact,
    ): void => {
        try {
            // Next.js uses thrown control-flow signals for expected navigation.
            if (
                error &&
                typeof error === "object" &&
                "digest" in error &&
                typeof error.digest === "string" &&
                (error.digest.startsWith("NEXT_REDIRECT;") ||
                    error.digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404") ||
                    error.digest === "NEXT_NOT_FOUND")
            )
                return;
            const code = incidentCode(error);
            const key = operation + ":" + code;
            const time = now();
            for (const [entry, at] of recent)
                if (time - at >= 60_000) recent.delete(entry);
            if (recent.has(key) || recent.size >= 20) return;
            recent.set(key, time);
            const event = buildIncidentEvent(
                { token, environment },
                {
                    service: "web",
                    stage: "browser",
                    operation,
                    code,
                    handled,
                    ...impact,
                },
            );
            void transport(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(event),
                credentials: "omit",
                referrerPolicy: "no-referrer",
                redirect: "error",
                keepalive: true,
                signal: AbortSignal.timeout(2_000),
            }).catch(() => {});
        } catch {
            // Error reporting cannot interrupt an operation or recurse.
        }
    };
}

let reporter: ReturnType<typeof createClientIncidentReporter> | undefined;
let installed = false;

export function reportClientIncident(
    operation: ClientOperation,
    error: unknown,
    handled = true,
    impact?: IncidentImpact,
): void {
    if (typeof window === "undefined" || process.env.NODE_ENV !== "production")
        return;
    try {
        const projectToken =
            process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
        const token =
            projectToken || process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
        if (!token) return;
        const url = projectToken
            ? null
            : new URL(
                  "/i/v0/e/",
                  process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL ||
                      "https://us.i.posthog.com",
              );
        if (url && (url.protocol !== "https:" || url.username || url.password))
            return;
        reporter ??= createClientIncidentReporter({
            token,
            endpoint: url?.href ?? "/ingest/i/v0/e/",
            environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "production",
            transport: window.fetch.bind(window),
        });
        reporter(operation, error, handled, impact);
    } catch {
        // Invalid telemetry configuration is not a product failure.
    }
}

export function installClientIncidentHandlers(): void {
    if (installed || typeof window === "undefined") return;
    installed = true;
    window.addEventListener("error", (event) => {
        if (event.error)
            reportClientIncident("browser.uncaught", event.error, false);
    });
    window.addEventListener("unhandledrejection", (event) => {
        reportClientIncident(
            "browser.unhandled_rejection",
            event.reason,
            false,
        );
    });
}
