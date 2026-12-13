import "server-only";
import { getPostHogClient } from "@/lib/posthog-server";

export async function captureAccountEvent(
    event: "signed_in" | "signed_out" | "account_created" | "account_deleted",
    distinctId: string,
) {
    try {
        const client = getPostHogClient();
        client.capture({
            event,
            distinctId,
            properties: { app: "ei-typebomb" },
        });
        await client.shutdown();
    } catch {
        // Analytics must not affect authentication.
    }
}
