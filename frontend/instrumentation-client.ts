import { installClientIncidentHandlers } from "./lib/analytics/client-incidents";
import posthog from "posthog-js";
import { sanitizePageview } from "./lib/analytics/pageview";

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const token = projectToken || process.env.NEXT_PUBLIC_POSTHOG_KEY;

if (!token && process.env.NODE_ENV !== "production") {
    console.error(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
    );
}

if (token && process.env.NODE_ENV === "production") {
    posthog.init(token, {
        api_host: projectToken
            ? "/ingest"
            : process.env.NEXT_PUBLIC_POSTHOG_HOST ||
              "https://us.i.posthog.com",
        ui_host: "https://us.posthog.com",
        defaults: "2026-01-30",
        capture_pageview: "history_change",
        before_send: sanitizePageview,
        capture_pageleave: false,
        autocapture: false,
        disable_session_recording: true,
        disable_conversations: true,
        capture_exceptions: false,
        ip: false,
        save_campaign_params: false,
        save_referrer: false,
        capture_heatmaps: false,
        enable_heatmaps: false,
        property_denylist: [
            "$current_url",
            "$referrer",
            "$initial_referrer",
            "$initial_current_url",
            "$prev_pageview_pathname",
            "$pathname",
            "$set_once",
            "title",
            "$session_entry_url",
        ],
    });
    posthog.register({ app: "ei-typebomb" });
    installClientIncidentHandlers();
}
