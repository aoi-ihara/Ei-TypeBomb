/** Callbacks shared by online play and offline recall components. */
export type InputChangeHandler = (
    input: string,
    failed?: boolean,
    feedback?: "timed-hint-reset",
) => void;

export type SelectionAnswerHandler = (
    isCorrect: boolean,
    hadMistake: boolean,
    responseMs: number | null,
    usedHint?: boolean,
) => void;

/** Card and selection views always report whether the hint was used. */
export type RecallAnswerHandler = (
    ...args: Required<Parameters<SelectionAnswerHandler>>
) => void;
