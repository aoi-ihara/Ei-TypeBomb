import {
    buildIncidentEvent,
    incidentCode,
} from "../../../backend/shared/incident-reporting";

type ClientOperation =
    | "browser.uncaught"
    | "browser.unhandled_rejection"
    | "room.save_request"
    | "learning.exit_flush";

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
    return (operation: ClientOperation, error: unknown, handled = true): void => {
        try {
            const code = incidentCode(error);
            const key = operation + ":" + code;
            const time = now();
            for (const [entry, at] of recent)
                if (time - at >= 60_000) recent.delete(entry);
            if (recent.has(key) || recent.size >= 20) return;
            recent.set(key, time);
            const event = buildIncidentEvent(
                { token, environment },
                { service: "web", stage: "browser", operation, code, handled },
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
): void {
    if (typeof window === "undefined" || process.env.NODE_ENV !== "production")
        return;
    try {
        const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
        const token = projectToken || process.env.NEXT_PUBLIC_POSTHOG_KEY;
        if (!token) return;
        const url = projectToken
            ? null
            : new URL(
                  "/i/v0/e/",
                  process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
              );
        if (url && (url.protocol !== "https:" || url.username || url.password))
            return;
        reporter ??= createClientIncidentReporter({
            token,
            endpoint: url?.href ?? "/ingest/i/v0/e/",
            environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "production",
            transport: window.fetch.bind(window),
        });
        reporter(operation, error, handled);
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
        reportClientIncident("browser.unhandled_rejection", event.reason, false);
    });
}
