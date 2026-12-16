import {
    incidentCode,
    sendIncident,
    type IncidentImpact,
} from "../../../shared/incident-reporting";
import type { Env } from "../types";

export function reportWorkerIncident(
    env: Env,
    stage: string,
    error: unknown,
    impact?: IncidentImpact,
): Promise<boolean> {
    return sendIncident(
        {
            token: env.ETB_API_POSTHOG_PUBLISHABLE,
            host: env.ETB_API_POSTHOG_URL,
            environment: env.ETB_DEPLOYMENT_ENVIRONMENT || "unknown",
        },
        {
            service: "worker",
            stage,
            code: incidentCode(error),
            source: stage,
            ...impact,
        },
    );
}
