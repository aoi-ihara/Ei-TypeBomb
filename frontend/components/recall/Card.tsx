"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { Item } from "@/type";
import Button from "@/components/ui/Button";
import "./card.css";
import { useSelectionShortcuts } from "@/lib/use-selection-shortcuts";
import {
    getActiveResponseMs,
    setResponseClockActive,
} from "@/lib/response-clock";
import { useResponseClock } from "@/lib/use-response-clock";
import type { RecallAnswerHandler } from "@/lib/recall-types";

type Phase = "hidden" | "revealed" | "unknown";
type Props = {
    item: Item;
    currentInput: string | null;
    isPaused?: boolean;
    onAnswer: RecallAnswerHandler;
    onSuccess: () => void;
};

export default function Card({
    item,
    currentInput,
    isPaused = false,
    onAnswer,
    onSuccess,
}: Readonly<Props>) {
    // ItemView is keyed by presentation, including consecutive repeats.
    const [phase, setPhase] = useState<Phase>("hidden");
    const phaseRef = useRef<Phase>("hidden");
    const completedRef = useRef(false);
    const promptId = useId();
    const questionRef = useRef<HTMLDivElement>(null);
    const nextButtonRef = useRef<HTMLDivElement>(null);
    const moveFocusToNext = useRef(false);
    const responseMsRef = useRef<number | null>(null);
    const disabled = currentInput !== null || isPaused;
    const isHidden = phase === "hidden";
    const responseClock = useResponseClock(!disabled && isHidden);

    const reveal = useCallback(
        (unknown: boolean) => {
            if (
                disabled ||
                completedRef.current ||
                phaseRef.current !== "hidden"
            )
                return;
            const nowMs = performance.now();
            responseMsRef.current = getActiveResponseMs(
                responseClock.current,
                nowMs,
            );
            setResponseClockActive(responseClock.current, false, nowMs);
            // WebKit can retain focus on the disabled mask after it is hidden.
            // Move focus to the replacement action only if this question owned it.
            moveFocusToNext.current =
                questionRef.current?.contains(document.activeElement) === true;
            const next = unknown ? "unknown" : "revealed";
            phaseRef.current = next;
            setPhase(next);
        },
        [disabled, responseClock],
    );

    useLayoutEffect(() => {
        if (phase === "hidden" || !moveFocusToNext.current) return;
        moveFocusToNext.current = false;
        nextButtonRef.current
            ?.querySelector<HTMLButtonElement>("button")
            ?.focus({ preventScroll: true });
    }, [phase]);

    const finish = useCallback(
        (remembered: boolean) => {
            if (
                disabled ||
                completedRef.current ||
                phaseRef.current === "hidden"
            )
                return;
            if (remembered && phaseRef.current !== "revealed") return;
            completedRef.current = true;
            // The selection callback expects one completed question. An incorrect
            // self-rating and an unknown answer both use the ordinary missed-
            // selection path, never the additional unknown/hint penalty.
            onAnswer(
                true,
                !remembered,
                remembered ? responseMsRef.current : null,
                false,
            );
            onSuccess();
        },
        [disabled, onAnswer, onSuccess],
    );

    const revealHint = useCallback(() => reveal(true), [reveal]);
    const handleOtherKeyDown = useCallback(
        (event: KeyboardEvent) => {
            if (completedRef.current) return;

            const current = phaseRef.current;
            if (event.key === "Enter" && current !== "revealed") {
                event.preventDefault();
                if (current === "hidden") reveal(false);
                else finish(false);
            } else if (current === "revealed") {
                if (event.key === "ArrowLeft" || event.key === "1") {
                    event.preventDefault();
                    finish(false);
                } else if (event.key === "ArrowRight" || event.key === "2") {
                    event.preventDefault();
                    finish(true);
                }
            }
        },
        [reveal, finish],
    );

    useSelectionShortcuts({
        questionRef,
        disabled,
        allowHint: true,
        hintUsed: !isHidden,
        revealHint,
        onOtherKeyDown: handleOtherKeyDown,
    });

    return (
        <div
            ref={questionRef}
            role="group"
            aria-labelledby={promptId}
            className="flex w-full flex-col items-center gap-4"
        >
            <div
                id={promptId}
                data-question-slide-width
                className="leading-loose text-xl text-center w-fit border border-(--color-border) px-3 rounded-lg py-1 font-serif"
                data-cursor="text"
            >
                {item.prompt}
            </div>
            <div
                data-question-slide-width
                className="flex w-full max-w-md flex-col items-center gap-4"
            >
                <div className="card-answer relative grid w-full place-items-center">
                    <div
                        aria-live="polite"
                        className={`card-answer-text col-start-1 row-start-1 max-h-full max-w-full overflow-y-auto whitespace-pre-wrap wrap-break-word text-center font-serif text-xl leading-loose ${isHidden ? "opacity-0" : "opacity-100"}`}
                        data-cursor={isHidden ? undefined : "text"}
                    >
                        {isHidden ? null : item.answer}
                    </div>
                    <button
                        type="button"
                        aria-label="解答を表示"
                        aria-keyshortcuts="Enter"
                        aria-hidden={!isHidden}
                        tabIndex={isHidden ? 0 : -1}
                        disabled={disabled || !isHidden}
                        data-cursor={isHidden ? "button" : undefined}
                        data-cursor-shape={
                            isHidden ? (disabled ? "2" : "0") : undefined
                        }
                        onClick={() => reveal(false)}
                        className={`card-mask col-start-1 row-start-1 h-12 w-full max-w-full rounded-lg bg-(--color-background-secondary) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-600 ${isHidden ? "cursor-pointer opacity-100" : "pointer-events-none opacity-0"}`}
                        style={{
                            backgroundImage:
                                "repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in srgb, var(--color-foreground) 13%, transparent) 4px 8px)",
                        }}
                    />
                </div>
                <div ref={nextButtonRef} className="min-h-12 w-full">
                    {phase === "hidden" ? (
                        <Button
                            className="w-full"
                            font="mono"
                            disabled={disabled}
                            onClick={() => reveal(true)}
                        >
                            分からない
                        </Button>
                    ) : phase === "unknown" ? (
                        <Button
                            className="w-full"
                            disabled={disabled}
                            iconName="chevronRight"
                            onClick={() => finish(false)}
                        >
                            続ける
                        </Button>
                    ) : (
                        <div className="w-full flex gap-4">
                            <Button
                                className="w-full"
                                aria-label="思い出せなかった"
                                aria-keyshortcuts="ArrowLeft 1"
                                iconName="x"
                                disabled={disabled}
                                onClick={() => finish(false)}
                            />
                            <Button
                                className="w-full"
                                aria-label="思い出せた"
                                aria-keyshortcuts="ArrowRight 2"
                                iconName="check"
                                disabled={disabled}
                                onClick={() => finish(true)}
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
