type AnalyticsProperties = Record<
    string,
    string | number | boolean | null | undefined
>;

type AnalyticsEvent =
    "player_joined" | "player_left" | "game_cancelled" | "server_error";

const apiKey = process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
const host = (process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL ?? "https://us.i.posthog.com").replace(
    /\/$/,
    "",
);

let missingKeyWarningShown = false;

export const capturePostHogEvent = (
    event: AnalyticsEvent,
    properties: AnalyticsProperties = {},
    distinctId = "server",
) => {
    if (!apiKey) {
        if (!missingKeyWarningShown) {
            missingKeyWarningShown = true;
            console.warn(
                "[POSTHOG] NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE is not configured; analytics events are disabled",
            );
        }
        return;
    }

    void fetch(`${host}/capture/`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            api_key: apiKey,
            event,
            distinct_id: distinctId,
            properties: {
                ...properties,
                $lib: "ei-typebomb-server",
                $lib_version: "1.0.0",
                $process_person_profile: false,
            },
        }),
    })
        .then((response) => {
            if (!response.ok) {
                throw new Error(
                    `PostHog responded with HTTP ${response.status}`,
                );
            }
        })
        .catch((error) => {
            console.error("[POSTHOG] failed to capture analytics event", error);
        });
};
