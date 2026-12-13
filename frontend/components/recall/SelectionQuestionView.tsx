"use client";

import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import type { Item } from "@/type";
import Button from "@/components/ui/Button";
import { createChoiceOptions, getDistractorIndices } from "@/lib/answer-mode";
import { useSelectionShortcuts } from "@/lib/use-selection-shortcuts";
import { getActiveResponseMs } from "@/lib/response-clock";
import { useResponseClock } from "@/lib/use-response-clock";
import type { RecallAnswerHandler } from "@/lib/recall-types";

type Props = {
    item: Item;
    items: Item[];
    currentInput: string | null;
    onAnswer: RecallAnswerHandler;
    onSuccess: (option: number) => void;
    choiceOptions?: string[];
    distractorConfig?: import("../../../backend/shared/distractors").DistractorConfig;
    isPaused?: boolean;
    allowHint?: boolean;
    choiceVariant?: "default" | "primary";
    masteryProgress?: ReactNode;
};

export default function SelectionQuestionView({
    item,
    items,
    currentInput,
    onAnswer,
    onSuccess,
    choiceOptions,
    distractorConfig,
    isPaused = false,
    allowHint = false,
    choiceVariant = "default",
    masteryProgress,
}: Readonly<Props>) {
    // The component is keyed by the presented turn, so options remain stable
    // even when online room snapshots rerender the surrounding game.
    const [options] = useState(
        () =>
            choiceOptions ??
            createChoiceOptions(item, items, Math.random, 4, distractorConfig),
    );
    const [wrongOptions, setWrongOptions] = useState<Set<number>>(
        () => new Set(),
    );
    const [isCompleted, setIsCompleted] = useState(false);
    const [hasUsedHint, setHasUsedHint] = useState(false);
    const promptId = useId();
    const questionRef = useRef<HTMLDivElement>(null);
    const disabled = currentInput !== null || isPaused || isCompleted;
    const responseClock = useResponseClock(!disabled);

    const revealHint = useCallback(() => {
        if (!allowHint || disabled || hasUsedHint) return;
        // Preserve wrong choices while disabling every remaining distractor.
        setWrongOptions((previous) => {
            const next = new Set(previous);
            for (const index of getDistractorIndices(options, item.answer))
                next.add(index);
            return next;
        });
        setHasUsedHint(true);
    }, [allowHint, disabled, hasUsedHint, options, item.answer]);

    const choose = useCallback(
        (index: number) => {
            if (
                disabled ||
                index < 0 ||
                index >= options.length ||
                wrongOptions.has(index)
            )
                return;

            const isCorrect = options[index] === item.answer;
            // Revealed answers are not independent recognition, even if the
            // learner clicked no wrong option before requesting the hint.
            const isAssisted = hasUsedHint || wrongOptions.size > 0;
            const responseMs =
                isCorrect && !isAssisted
                    ? getActiveResponseMs(
                          responseClock.current,
                          performance.now(),
                      )
                    : null;
            onAnswer(
                isCorrect,
                isCorrect && isAssisted,
                responseMs,
                hasUsedHint,
            );
            if (isCorrect) {
                setIsCompleted(true);
                onSuccess(index);
            } else {
                // A wrong choice can never be submitted again this turn.
                setWrongOptions((previous) => new Set(previous).add(index));
            }
        },
        [
            disabled,
            options,
            wrongOptions,
            hasUsedHint,
            item.answer,
            onAnswer,
            onSuccess,
            responseClock,
        ],
    );

    const handleOtherKeyDown = useCallback(
        (event: KeyboardEvent) => {
            if (!/^[1-4]$/.test(event.key)) return;
            const index = Number(event.key) - 1;
            if (index >= options.length || wrongOptions.has(index)) return;
            event.preventDefault();
            choose(index);
        },
        [choose, options.length, wrongOptions],
    );

    useSelectionShortcuts({
        questionRef,
        disabled,
        allowHint,
        hintUsed: hasUsedHint,
        revealHint,
        onOtherKeyDown: handleOtherKeyDown,
    });

    return (
        <div
            ref={questionRef}
            className="flex flex-col w-full gap-4 items-center"
        >
            <div className="flex w-full min-w-0 flex-col items-center">
                <div
                    id={promptId}
                    data-question-slide-width
                    className="leading-loose text-xl text-center w-fit max-w-full wrap-anywhere border border-(--color-border) px-3 rounded-lg py-1 font-serif"
                    data-cursor="text"
                >
                    {item.prompt}
                </div>
            </div>
            {masteryProgress}
            <div
                data-question-slide-width
                role="group"
                aria-labelledby={promptId}
                className="max-w-lg w-full flex flex-col gap-4"
            >
                {options.map((option, index) => (
                    <Button
                        key={option + ":" + index}
                        type="button"
                        aria-keyshortcuts={String(index + 1)}
                        variant={choiceVariant}
                        padding="large"
                        alignment="left"
                        className="w-full"
                        disabled={disabled || wrongOptions.has(index)}
                        onClick={() => choose(index)}
                    >
                        <span className="font-mono">{index + 1}. </span>
                        <span className="font-serif text-xl font-normal wrap-anywhere">
                            {" "}
                            {option}
                        </span>
                    </Button>
                ))}
                {allowHint && (
                    <Button
                        type="button"
                        className="w-full"
                        font="mono"
                        disabled={disabled || hasUsedHint}
                        onClick={revealHint}
                    >
                        分からない
                    </Button>
                )}
            </div>
        </div>
    );
}
