import "server-only";
import { promptVersionOptions } from "@/lib/posthog-prompt-options";
import { Prompts } from "@posthog/ai";
import { getPostHogClient } from "@/lib/posthog-server";

const prompts = new Prompts({ posthog: getPostHogClient() });

export async function getRoomSearchPrompts() {
    const [classification, search] = await Promise.all([
        prompts.get("etb-tag-creation", promptVersionOptions),
        prompts.get("etb-room-search", {
            ...promptVersionOptions,
            fallback:
                "Evaluate the room the user is asking for. Give low scores to criteria the query does not request.",
        }),
    ]);
    if (
        typeof classification.prompt !== "string" ||
        !classification.prompt.trim() ||
        typeof search.prompt !== "string" ||
        !search.prompt.trim()
    ) {
        throw new Error("Invalid room search prompts");
    }
    return { instructions: classification.prompt, task: search.prompt };
}
