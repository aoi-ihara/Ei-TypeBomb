import {
    recognitionMemory,
    type AnswerModeResult,
    type ItemMemoryState,
} from "./memory";

const GRAPH_SAMPLES = 96;
const STABILITY_REFERENCE_DAYS = 180;

/** Stability of a reviewed track, using the same evidence as the play bar. */
export function getGraphStability(
    memory: ItemMemoryState | undefined,
    mode: AnswerModeResult,
): number {
    if (mode === "selection") {
        const { anchor, stability } = recognitionMemory(
            memory?.answerModeStats?.recognition,
        );
        return anchor !== null &&
            Number.isFinite(Date.parse(anchor)) &&
            (memory?.answerModeStats?.recognition.attempts ?? 0) > 0 &&
            Number.isFinite(stability)
            ? stability
            : 0;
    }
    const stability = memory?.stability;
    return memory?.lastReviewedAt &&
        Number.isFinite(Date.parse(memory.lastReviewedAt)) &&
        memory.reviewCount > 0 &&
        typeof stability === "number" &&
        Number.isFinite(stability)
        ? Math.max(0, stability)
        : 0;
}

/**
 * A bounded, single-background visualization: no DOM node per word.
 * Each position represents an equal share of the room's vocabulary, ranked
 * by the stability of the applicable (recall or recognition) memory track.
 */
export function stabilityGradient(
    ids: readonly string[],
    memories: Readonly<Record<string, ItemMemoryState>>,
    defaultMode: AnswerModeResult,
    modes?: Readonly<Record<string, AnswerModeResult>>,
) {
    const sorted = [...new Set(ids)]
        .map((id) =>
            getGraphStability(memories[id], modes?.[id] ?? defaultMode),
        )
        .sort((a, b) => b - a);

    if (!sorted.length) return "var(--color-background-secondary)";
    const samples = Math.min(GRAPH_SAMPLES, sorted.length);
    const stops: string[] = [];
    for (let i = 0; i < samples; i++) {
        const start = Math.floor((i * sorted.length) / samples);
        const end = Math.max(
            start + 1,
            Math.floor(((i + 1) * sorted.length) / samples),
        );
        let strength = 0;
        for (let j = start; j < end; j++) {
            const scaled =
                Math.log1p(sorted[j]) / Math.log1p(STABILITY_REFERENCE_DAYS);
            // Emphasize early progress without changing the stability ranking.
            strength += Math.sqrt(Math.min(1, Math.max(0, scaled)));
        }
        strength /= end - start;
        // Interpolate colors, not DOM boxes; each gradient stop is a percentile.
        const cyan = Math.round(strength * 1000) / 10;
        const color = `color-mix(in oklab, var(--color-background-secondary) ${100 - cyan}%, var(--color-cyan-600) ${cyan}%)`;
        const position = samples === 1 ? 0 : (i / (samples - 1)) * 100;
        stops.push(`${color} ${position}%`);
    }
    // A single sample should paint the whole bar.
    if (samples === 1) stops.push(`${stops[0].slice(0, -3)} 100%`);
    return `linear-gradient(to right, ${stops.join(", ")})`;
}
