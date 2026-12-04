import { Prompts } from "@posthog/ai";
import { PostHog } from "posthog-node";

let prompts: Prompts | undefined;

function getPrompts() {
    if (prompts) return prompts;

    const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ||
        process.env.NEXT_PUBLIC_POSTHOG_KEY;
    const key = process.env.POSTHOG_PERSONAL_API_KEY;
    if (!token || !key) throw new Error("Missing PostHog prompt credentials");

    // Prompt management uses the application host, not the ingestion host.
    const configuredHost = process.env.POSTHOG_APP_HOST ||
        process.env.NEXT_PUBLIC_POSTHOG_HOST;
    const host = configuredHost?.startsWith("https://")
        ? configuredHost.replace("://us.i.posthog.com", "://us.posthog.com")
            .replace("://eu.i.posthog.com", "://eu.posthog.com")
        : "https://us.posthog.com";

    prompts = new Prompts({
        posthog: new PostHog(token, {
            host,
            personalApiKey: key,
            fetchRetryCount: 0,
            flushAt: 1,
            flushInterval: 0,
        }),
    });
    return prompts;
}

export async function getTagCreationPrompt(): Promise<string> {
    // Do not silently replace the managed prompt with a hardcoded one.
    const result = await getPrompts().get("etb-tag-creation", {
        label: "production",
    });
    if (typeof result.prompt !== "string" || !result.prompt.trim()) {
        throw new Error("Invalid tag creation prompt");
    }
    return result.prompt;
}
