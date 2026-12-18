import {
    type IncidentImpact,
    incidentCode,
    incidentSource,
    sendIncident,
} from "../../../shared/incident-reporting";

export function reportNodeIncident(
    stage: string,
    error?: unknown,
    handled = true,
    impact?: IncidentImpact,
): Promise<boolean> {
    return sendIncident(
        {
            token:
                process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE,
            host:
                process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL,
            environment: process.env.NODE_ENV || "production",
            commit:
                process.env.RENDER_GIT_COMMIT ||
                process.env.VERCEL_GIT_COMMIT_SHA,
        },
        {
            service: "node-server",
            stage,
            code: incidentCode(error),
            source: incidentSource(new Error().stack),
            handled,
            ...impact,
        },
    );
}
