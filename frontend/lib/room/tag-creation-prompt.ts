import "server-only";
import { Prompts } from "@posthog/ai";
import { getPostHogClient } from "@/lib/posthog-server";

const prompts = new Prompts({ posthog: getPostHogClient() });

export async function getTagCreationPrompt(): Promise<string> {
    // Follow the existing word generation prompt lookup, but without a
    // fallback: classification must use the managed prompt.
    const result = await prompts.get("etb-tag-creation", {});
    if (typeof result.prompt !== "string" || !result.prompt.trim()) {
        throw new Error("Invalid tag creation prompt");
    }
    return result.prompt;
}
