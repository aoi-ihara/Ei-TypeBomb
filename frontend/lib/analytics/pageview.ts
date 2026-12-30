import type { BeforeSendFn } from "posthog-js";
import { getProfileUsername, parseRoomPath } from "../room/urls";

const staticRoutes = new Set([
    "/",
    "/latest",
    "/mine",
    "/saved",
    "/server-url",
    "/server-health",
    "/sign-up",
    "/sign-up/check-email",
    "/sign-up/confirm",
    "/sign-up/profile",
    "/oauth/consent",
    "/sign-in",
    "/sign-in/reset-password",
    "/sign-in/reset-password/check-email",
    "/account",
    "/account/apps",
    "/account/integrations",
    "/account/settings",
    "/account/settings/appearance",
    "/account/settings/audio",
    "/account/info",
    "/account/security",
    "/account/security/password",
    "/account/security/password/check-email",
    "/account/security/email",
    "/account/security/email/check-email",
    "/docs/law/terms-of-use",
    "/docs/guides/mcp",
]);

function pageRoute(pathname: string): string {
    const path = pathname.replace(/\/$/, "") || "/";
    if (staticRoutes.has(path)) return path;
    if (getProfileUsername(path.slice(1))) return "/@:username";

    const room = parseRoomPath(path);
    if (!room) return "/other";
    const base = room.username ? "/@:username/:link" : "/:link";
    return room.subroute ? base + "/" + room.subroute : base;
}

// Keep the identifiers needed for visitor and session counts. SDK-generated
// navigation properties can include URLs, referrers, titles or query values.
const pageviewProperties = [
    "distinct_id",
    "$device_id",
    "$user_id",
    "$session_id",
    "$window_id",
    "$pageview_id",
    "$insert_id",
    "$lib",
    "$lib_version",
    "$is_identified",
    "$process_person_profile",
    "token",
];

export const sanitizePageview: BeforeSendFn = (event) => {
    if (!event || event.event !== "$pageview") return event;
    const properties = Object.fromEntries(
        pageviewProperties
            .filter((key) => Object.hasOwn(event.properties, key))
            .map((key) => [key, event.properties[key]]),
    );
    const { pathname, origin, host } = window.location;
    const route = pageRoute(pathname);
    return {
        event: event.event,
        uuid: event.uuid,
        timestamp: event.timestamp,
        properties: {
            ...properties,
            app: "ei-typebomb",
            page_route: route,
            // Restore only redacted navigation fields after the SDK denylist.
            $pathname: route,
            $current_url: origin + route,
            $host: host,
        },
    };
};
