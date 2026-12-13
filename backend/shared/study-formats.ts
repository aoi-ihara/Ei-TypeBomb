import { getTypingAnswer } from "./typing-answer.cjs";
import type { Item } from "./types";
import {
    sampleWeightedDistractors,
    type DistractorConfig,
} from "./distractors";

export const DISABLABLE_FORMATS = ["typing", "multiple_choice"] as const;
export type DisablableFormat = (typeof DISABLABLE_FORMATS)[number];
export type StudyFormat = DisablableFormat | "flashcard";
export const MAX_SUBMITTED_TYPING_LENGTH = 2048;

export type StudyAnswer =
    | { format: "typing"; value: string }
    | { format: "multiple_choice"; option: number }
    | { format: "flashcard" };

export type WordSubmission = StudyAnswer & {
    gameId: string;
    bombId: string;
    turn: number;
};

export function isDisabledFormats(value: unknown): value is DisablableFormat[] {
    return (
        Array.isArray(value) &&
        value.length <= DISABLABLE_FORMATS.length &&
        new Set(value).size === value.length &&
        Array.from(value).every((format) => DISABLABLE_FORMATS.includes(format))
    );
}

export function orderedDisabledFormats(
    formats: readonly DisablableFormat[] = [],
): DisablableFormat[] {
    return DISABLABLE_FORMATS.filter((format) => formats.includes(format));
}

export function canCreateChoices(item: Item, items: readonly Item[]): boolean {
    return (
        !!item.answer.trim() &&
        items.some(
            (other) =>
                other.id !== item.id &&
                !!other.answer.trim() &&
                other.answer !== item.answer,
        )
    );
}

export function getStudyFormat(
    item: Item,
    items: readonly Item[],
    disabled: readonly DisablableFormat[] = [],
    preferTyping = true,
    maxTypingLength = Number.POSITIVE_INFINITY,
): StudyFormat {
    if (preferTyping && !disabled.includes("typing")) {
        const answer = getTypingAnswer(item);
        if (answer !== null && answer.length <= maxTypingLength)
            return "typing";
    }
    if (!disabled.includes("multiple_choice") && canCreateChoices(item, items))
        return "multiple_choice";
    return "flashcard";
}

export function getOnlineStudyFormat(
    item: Item,
    items: readonly Item[],
    disabled?: readonly DisablableFormat[],
): StudyFormat {
    return getStudyFormat(
        item,
        items,
        disabled,
        true,
        MAX_SUBMITTED_TYPING_LENGTH,
    );
}

const shuffle = <T>(values: T[], random: () => number): T[] => {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
        const target = Math.min(index, Math.floor(random() * (index + 1)));
        [result[index], result[target]] = [result[target], result[index]];
    }
    return result;
};

// Classify the written answer, independent of room language and tag availability.
function answerKind(answer: string) {
    const value = answer.normalize("NFKC").trim();
    if (
        /^[+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?%?$/.test(
            value,
        )
    )
        return "number";
    const letters = value.replace(/[^\p{L}]/gu, "");
    if (!letters) return;
    if (/^\p{Script=Latin}+$/u.test(letters)) return "latin";
    if (/^\p{Script=Han}+$/u.test(letters)) return "han";
    if (/^[\p{Script=Hangul}\p{Script=Han}]+$/u.test(letters)) return "hangul";
    if (
        /^[\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script=Han}]+$/u.test(
            letters,
        )
    )
        return "kana";
}

function selectDistractors(
    item: Item,
    items: readonly Item[],
    shuffled: string[],
    count: number,
    random: () => number,
    config?: DistractorConfig,
): string[] | undefined {
    if (!count || shuffled.length <= count) return;
    const kind = answerKind(item.answer);
    const matches = kind
        ? shuffled.filter((answer) => answerKind(answer) === kind)
        : [];
    if (!matches.length || matches.length === shuffled.length)
        return sampleWeightedDistractors(item, items, count, random, config);

    const pool = new Set(matches);
    if (matches.length < count) {
        const fillers = shuffled
            .filter((answer) => !pool.has(answer))
            .slice(0, count - matches.length);
        return [...matches, ...fillers];
    }
    if (matches.length === count) return matches;
    const candidates = items.filter((candidate) => pool.has(candidate.answer));
    return (
        sampleWeightedDistractors(item, candidates, count, random, config) ??
        matches.slice(0, count)
    );
}

export const createChoiceOptions = (
    item: Item,
    items: readonly Item[],
    random: () => number = Math.random,
    optionCount = 4,
    config?: DistractorConfig,
): string[] => {
    const correct = item.answer;
    const distractors = Array.from(
        new Set(
            items
                .filter((candidate) => candidate.id !== item.id)
                .map((candidate) => candidate.answer)
                .filter((answer) => answer.trim() && answer !== correct),
        ),
    );
    const count = Math.min(3, Math.max(0, optionCount - 1));
    // Keep the legacy RNG sequence for the correct-answer index. Weighted
    // selection consumes randomness only after the original choices are set.
    const shuffled = shuffle(distractors, random);
    const legacyOptions = shuffle(
        [correct, ...shuffled.slice(0, count)],
        random,
    );
    const selected = selectDistractors(
        item,
        items,
        shuffled,
        count,
        random,
        config,
    );
    if (!selected) return legacyOptions;
    const selectedDistractors = shuffle(selected, random);
    let next = 0;
    return legacyOptions.map((answer) =>
        answer === correct ? correct : selectedDistractors[next++],
    );
};

// Stable choice order for the holder, observers and a replacement game server.
export function onlineChoiceOptions(
    item: Item,
    items: readonly Item[],
    gameId: string,
    bombId: string,
    turn: number,
    config?: DistractorConfig,
): string[] {
    let seed = 2166136261;
    for (const char of JSON.stringify([gameId, bombId, turn])) {
        seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
    }
    return createChoiceOptions(
        item,
        items,
        () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        },
        4,
        config,
    );
}
