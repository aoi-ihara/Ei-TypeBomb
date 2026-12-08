import { getTypingAnswer } from "./typing-answer.cjs";
import type { Item } from "./types";
import { getSimilarAnswers, type DistractorConfig } from "./distractors";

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
    return Array.isArray(value) &&
        value.length <= DISABLABLE_FORMATS.length &&
        new Set(value).size === value.length &&
        Array.from(value).every((format) => DISABLABLE_FORMATS.includes(format));
}

export function orderedDisabledFormats(formats: readonly DisablableFormat[] = []): DisablableFormat[] {
    return DISABLABLE_FORMATS.filter((format) => formats.includes(format));
}

export function canCreateChoices(item: Item, items: readonly Item[]): boolean {
    return !!item.answer.trim() && items.some(
        (other) => other.id !== item.id && !!other.answer.trim() && other.answer !== item.answer,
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
        if (answer !== null && answer.length <= maxTypingLength) return "typing";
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
    return getStudyFormat(item, items, disabled, true, MAX_SUBMITTED_TYPING_LENGTH);
}

const shuffle = <T,>(values: T[], random: () => number): T[] => {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
        const target = Math.min(
            index,
            Math.floor(random() * (index + 1)),
        );
        [result[index], result[target]] = [result[target], result[index]];
    }
    return result;
};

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
    const count = Math.max(0, optionCount - 1);
    const similar = getSimilarAnswers(item, items, config);
    // Preserve the original correct-answer index, even for older online clients
    // and rollback servers that do not know about distractorConfig.
    const legacyOptions = shuffle([correct, ...shuffle(distractors, random).slice(0, count)], random);
    if (!similar.size) return legacyOptions;
    const selectedDistractors = shuffle(distractors.filter(answer => similar.has(answer)), random).slice(0, count);
    if (selectedDistractors.length < count) {
        const selected = new Set(selectedDistractors);
        selectedDistractors.push(...shuffle(
            distractors.filter(answer => !selected.has(answer)), random,
        ).slice(0, count - selectedDistractors.length));
    }
    let next = 0;
    return legacyOptions.map(answer => answer === correct ? correct : selectedDistractors[next++]);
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
    return createChoiceOptions(item, items, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    }, 4, config);
}
