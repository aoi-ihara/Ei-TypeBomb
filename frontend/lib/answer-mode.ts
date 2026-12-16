import {
    getStudyFormat,
    type DisablableFormat,
    type StudyFormat,
} from "../../backend/shared/study-formats";
import type { Item } from "@/type";
import { getTypingAnswer } from "../../backend/shared/typing-answer.cjs";
export { getTypingAnswer };
export { createChoiceOptions } from "../../backend/shared/study-formats";

export type AnswerMode = "selection" | "input";
export type OfflineAnswerMode = AnswerMode | "card";

// Card practice deliberately shares the selection memory model for now.
export const toLearningAnswerMode = (mode: OfflineAnswerMode): AnswerMode =>
    mode === "card" ? "selection" : mode;

// Self-assessment remains a meaningful binary choice even without distractors.
export const getRecognitionChoiceCount = (
    mode: OfflineAnswerMode,
    distinctAnswers: number,
): number => (mode === "card" ? Math.max(2, distinctAnswers) : distinctAnswers);

// ItemView falls back to selection for answers that cannot be typed.
// Keep progress calculations in sync with the mode actually rendered.
export const getEffectiveAnswerMode = (
    item: Item,
    requestedMode: AnswerMode,
): AnswerMode =>
    requestedMode === "input" && getTypingAnswer(item) !== null
        ? "input"
        : "selection";

export type AnswerModeOption = { value: OfflineAnswerMode; label: string };

export const ANSWER_MODE_LABELS: Readonly<Record<OfflineAnswerMode, string>> = {
    input: "タイピング",
    selection: "選択",
    card: "カード",
};

const ANSWER_MODE_OPTIONS: AnswerModeOption[] = [
    { value: "input", label: ANSWER_MODE_LABELS.input },
    { value: "selection", label: ANSWER_MODE_LABELS.selection },
    { value: "card", label: ANSWER_MODE_LABELS.card },
];

export const normalizeAnswerMode = (
    value: unknown,
    options: readonly AnswerModeOption[],
): OfflineAnswerMode =>
    options.find((option) => option.value === value)?.value ??
    options[0]?.value ??
    "card";

export function getAnswerModeOptions(
    items: Item[],
    disabled: readonly DisablableFormat[] = [],
) {
    const typing = !disabled.includes("typing") && items.some(getTypingAnswer);
    let firstAnswer: string | undefined;
    const choice =
        !disabled.includes("multiple_choice") &&
        items.some(({ answer }) => {
            if (!answer.trim()) return false;
            firstAnswer ??= answer;
            return answer !== firstAnswer;
        });
    return ANSWER_MODE_OPTIONS.filter(
        ({ value }) =>
            value === "card" || (value === "input" ? typing : choice),
    );
}

export const answerModeFromFormat = (format: StudyFormat): OfflineAnswerMode =>
    format === "typing"
        ? "input"
        : format === "multiple_choice"
          ? "selection"
          : "card";

export function getOfflineItemMode(
    item: Item,
    items: Item[],
    requested: OfflineAnswerMode,
    disabled: readonly DisablableFormat[] = [],
): OfflineAnswerMode {
    if (requested === "card") return "card";
    return answerModeFromFormat(
        getStudyFormat(item, items, disabled, requested === "input"),
    );
}

// All distractors disappear in offline "I don't know" hint mode.
export const getDistractorIndices = (
    options: string[],
    correctAnswer: string,
): number[] =>
    options.flatMap((option, index) =>
        option === correctAnswer ? [] : [index],
    );
