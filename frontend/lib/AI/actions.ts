"use server";

import { serverError } from "@/lib/server-console";
import { generateWords } from "./generateWords";
import { validateGenerationTheme } from "./generation-limits.mjs";
import {
    consumeGeminiGeneration,
    GenerationUsageError,
    getGeminiUsage,
} from "./usage";
import type { LegacyWord } from "@/type";

export async function getGeminiUsageAction() {
    return getGeminiUsage();
}

export async function generateWordsAction(
    theme: string,
): Promise<{ words: LegacyWord[] } | { error: string }> {
    const error = validateGenerationTheme(theme);
    if (error) return { error };

    try {
        console.time("usage");
        await consumeGeminiGeneration();
        console.timeEnd("usage");

        console.time("gemini");
        const words = await generateWords(theme);
        console.timeEnd("gemini");

        return { words };
    } catch (error) {
        if (!(error instanceof GenerationUsageError))
            serverError(
                "Gemini generation failed",
                error,
                "SERVER",
                "ai.generate_words",
            );
        return {
            error:
                error instanceof GenerationUsageError
                    ? error.message
                    : "問題の生成に失敗しました。もう一度お試しください。",
        };
    }
}
