import { PostHog } from "posthog-node";
import { serverError } from "./server-console";

export function getPostHogClient(): PostHog {
    const token =
        process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
    const host = process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL;

    if (!token && process.env.NODE_ENV !== "production") {
        serverError(
            "PostHog project token is missing; events may be silently missed",
            undefined,
            "POSTHOG",
        );
    }

    return new PostHog(token ?? "", {
        host: host ?? "https://us.i.posthog.com",
        secretKey: process.env.ETB_API_POSTHOG_SECRET,
        flushAt: 1,
        flushInterval: 0,
    });
}
