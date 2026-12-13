import type { InputChangeHandler } from "@/lib/recall-types";
import {
    correctPrefixLength,
    getInitialCueLength,
} from "@/lib/playground/recall-input";
import {
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { getActiveElapsedMs as calculateActiveElapsedMs } from "@/lib/playground/active-clock";
import {
    createAutomaticHintEvidence,
    recordAutomaticHintInput,
    revealAutomaticHint,
    summarizeAutomaticHintEvidence,
} from "@/lib/playground/automatic-hint-evidence";
import KanaTypingBoxes from "@/components/recall/KanaTypingBoxes";
import {
    decodeKanaProgress,
    kanaCompositionLayout,
    editKanaCell,
    normalizeKanaKey,
    hasHiragana,
    nextKanaCursor,
    normalizeTypingInput,
    displayTypingCharacter,
    shouldIgnoreNonSpaceAtSpace,
    shouldClearForTimedHint,
    shouldIgnoreIncorrectHintKey,
} from "@/lib/romaji-input.mjs";
import { flushSync } from "react-dom";
import { io } from "@/lib/room/socket";
import { getAuthToken } from "@/lib/room/auth";
import type {
    LearningMode,
    RecallObservation,
    RecallProgress,
} from "@/lib/playground/memory";

const DEFAULT_CUE_STEPS = [0.2, 0.4, 0.7, 1];
const DEFAULT_HINT_DELAYS_MS = [1_000, 1_500, 2_000, 2_500];

const isSoundEffectsEnabled = () => {
    if (typeof document === "undefined") return true;

    return document.cookie
        .split(";")
        .some(
            (cookie) =>
                cookie.trim() === "sound-effects=true" ||
                cookie.trim() === "sound-effects",
        );
};

function TypingAttempt({
    prompt,
    typingAnswer,
    answer,
    onSuccess,
    onChangeInput,
    currentInput,
    bombStatus,
    hasDuplicatePrompt = false,
    enableRemoteTypingSync = true,
    learningMode,
    initialCueRatio = 0,
    cueSteps = DEFAULT_CUE_STEPS,
    hintDelaysMs = DEFAULT_HINT_DELAYS_MS,
    onRecallProgress,
    onRecallComplete,
    isPaused = false,
    masteryProgress,
    remoteHintLength,
    onHintChange,
}: {
    prompt: string;
    typingAnswer: string | null;
    answer: string;
    onSuccess: (value: string) => void;
    onChangeInput: InputChangeHandler;
    currentInput: string | null;
    bombStatus?: number | null;
    hasDuplicatePrompt?: boolean;
    enableRemoteTypingSync?: boolean;
    learningMode?: LearningMode;
    initialCueRatio?: number;
    cueSteps?: number[];
    hintDelaysMs?: number[] | null;
    onRecallProgress?: (progress: RecallProgress) => void;
    onRecallComplete?: (observation: RecallObservation) => void;
    isPaused?: boolean;
    masteryProgress?: ReactNode;
    remoteHintLength?: number;
    onHintChange?: (length: number) => void;
}) {
    const promptId = useId();
    const [inputFocused, setInputFocused] = useState(false);
    // Adaptive practice must offer a genuinely unaided attempt.
    const baseHintCount = hasDuplicatePrompt && !learningMode ? 1 : 0;
    const initialCueLength = typingAnswer
        ? getInitialCueLength(
              typingAnswer.length,
              initialCueRatio,
              baseHintCount,
          )
        : baseHintCount;
    const [timedHintCount, setTimedHintCount] = useState(0);
    const timedHintIndexRef = useRef(0);
    const [revealedHintLength, setRevealedHintLength] =
        useState(initialCueLength);
    const [input, setInput] = useState<string[]>(
        typingAnswer ? Array(typingAnswer.length).fill("") : [],
    );
    const [kanaComposing, setKanaComposing] = useState("");
    const kanaCommitSpansRef = useRef<number[]>([]);
    const isKanaAnswer = Boolean(typingAnswer && hasHiragana(typingAnswer));
    const inputStateRef = useRef(input);
    const kanaComposingRef = useRef("");
    const currentSelectionRef = useRef(0);
    const revealedHintLengthRef = useRef(initialCueLength);
    const automaticHintEvidenceRef = useRef(
        createAutomaticHintEvidence(typingAnswer ?? "", initialCueLength),
    );
    const onChangeInputRef = useRef(onChangeInput);
    const onHintChangeRef = useRef(onHintChange);
    const [currentSelection, setCurrentSelection] = useState(0);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const imeActive = useRef(false);
    const [syncedInput, setSyncedInput] = useState("");
    const questionKey = JSON.stringify([prompt, typingAnswer]);
    const recallStartedAtRef = useRef(0);
    const pausedAtRef = useRef<number | null>(null);
    const totalPausedMsRef = useRef(0);
    const firstKeyAtRef = useRef<number | null>(null);
    const attemptCountRef = useRef(1);
    const incorrectInputCountRef = useRef(0);
    const maxCorrectPrefixRef = useRef(0);
    const lastCorrectProgressAtRef = useRef(0);
    const lastHintAtRef = useRef(0);
    const cueStepsKey = cueSteps.join(",");
    const hintDelaysKey = hintDelaysMs?.join(",") ?? "disabled";
    const getActiveElapsedMs = useCallback(
        () =>
            calculateActiveElapsedMs(
                performance.now(),
                recallStartedAtRef.current,
                totalPausedMsRef.current,
                pausedAtRef.current,
            ),
        [],
    );

    const isReadonly = currentInput !== null;
    const manualHints = Boolean(learningMode) && !isReadonly;
    useEffect(() => {
        if (!isReadonly && typingAnswer && initialCueLength > 0)
            onHintChangeRef.current?.(initialCueLength);
    }, [isReadonly, typingAnswer, initialCueLength, questionKey]);

    const [answerRevealed, setAnswerRevealed] = useState(false);
    const lastKeyWasSpaceRef = useRef(false);
    const hintEventsRef = useRef<NonNullable<RecallProgress["hintEvents"]>>([]);
    const completedRef = useRef(false);

    useEffect(() => {
        inputStateRef.current = input;
        kanaComposingRef.current = kanaComposing;
        currentSelectionRef.current = currentSelection;
        onChangeInputRef.current = onChangeInput;
        onHintChangeRef.current = onHintChange;
    }, [input, kanaComposing, currentSelection, onChangeInput, onHintChange]);

    useEffect(() => {
        if (isReadonly || !typingAnswer) return;

        recallStartedAtRef.current = performance.now();
        pausedAtRef.current = null;
        totalPausedMsRef.current = 0;
        firstKeyAtRef.current = null;
        attemptCountRef.current = 1;
        incorrectInputCountRef.current = 0;
        maxCorrectPrefixRef.current = 0;
        timedHintIndexRef.current = 0;
        lastCorrectProgressAtRef.current = 0;
        lastHintAtRef.current = 0;
    }, [typingAnswer, isReadonly, questionKey]);

    useEffect(() => {
        if (isPaused) {
            if (pausedAtRef.current === null)
                pausedAtRef.current = performance.now();
            return;
        }

        if (pausedAtRef.current !== null) {
            totalPausedMsRef.current += performance.now() - pausedAtRef.current;
            pausedAtRef.current = null;
        }
    }, [isPaused]);

    useEffect(() => {
        if (isReadonly || !typingAnswer) return;
        revealedHintLengthRef.current = initialCueLength;
        lastCorrectProgressAtRef.current = getActiveElapsedMs();
        lastHintAtRef.current = 0;
    }, [
        typingAnswer,
        initialCueLength,
        isReadonly,
        questionKey,
        getActiveElapsedMs,
    ]);

    useEffect(() => {
        if (isReadonly || !typingAnswer || isPaused) return;

        const activeHintDelays = hintDelaysMs;
        if (
            manualHints ||
            activeHintDelays === null ||
            activeHintDelays.length === 0 ||
            initialCueRatio >= 1
        )
            return;

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let hintIndex = timedHintIndexRef.current;

        const getHintDelay = () =>
            Math.max(
                250,
                activeHintDelays[
                    Math.min(hintIndex, activeHintDelays.length - 1)
                ] ?? 250,
            );

        const schedule = () => {
            if (cancelled) return;

            const now = getActiveElapsedMs();
            const anchorAt = Math.max(
                lastCorrectProgressAtRef.current,
                lastHintAtRef.current,
            );
            const waitMs = Math.max(25, anchorAt + getHintDelay() - now);

            timer = setTimeout(() => {
                if (cancelled || completedRef.current) return;

                if (isPaused) return;
                const firedAt = getActiveElapsedMs();
                const latestAnchorAt = Math.max(
                    lastCorrectProgressAtRef.current,
                    lastHintAtRef.current,
                );

                // Correct user progress may have happened while this timer was waiting.
                if (firedAt - latestAnchorAt < getHintDelay()) {
                    schedule();
                    return;
                }

                const currentLength = revealedHintLengthRef.current;
                if (currentLength >= typingAnswer.length) return;

                const prefixLength = correctPrefixLength(
                    inputStateRef.current,
                    typingAnswer,
                );
                const nextRatio =
                    cueSteps.find(
                        (ratio) =>
                            ratio >
                            Math.max(currentLength, prefixLength) /
                                typingAnswer.length,
                    ) ?? 1;
                const nextLength = Math.min(
                    typingAnswer.length,
                    Math.max(
                        currentLength,
                        Math.ceil(typingAnswer.length * nextRatio),
                        prefixLength,
                    ),
                );

                if (nextLength <= currentLength) return;

                revealAutomaticHint(
                    automaticHintEvidenceRef.current,
                    typingAnswer,
                    inputStateRef.current,
                    nextLength,
                );
                revealedHintLengthRef.current = nextLength;
                setRevealedHintLength(nextLength);
                onHintChangeRef.current?.(nextLength);
                setTimedHintCount((count) => count + 1);
                lastHintAtRef.current = firedAt;
                timedHintIndexRef.current = ++hintIndex;

                if (
                    shouldClearForTimedHint(
                        typingAnswer,
                        inputStateRef.current,
                        nextLength,
                        currentSelectionRef.current,
                        kanaComposingRef.current,
                    )
                ) {
                    attemptCountRef.current += 1;
                    inputStateRef.current = Array(typingAnswer.length).fill("");
                    setInput(inputStateRef.current);
                    setKanaComposing("");
                    kanaCommitSpansRef.current = [];
                    setCurrentSelection(0);
                    // A timed hint clears the attempt, but is not a separate
                    // submitted wrong answer for learning statistics.
                    onChangeInputRef.current("", false, "timed-hint-reset");
                }

                if (nextLength < typingAnswer.length) schedule();
            }, waitMs);
        };

        schedule();

        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [
        manualHints,
        cueSteps,
        cueStepsKey,
        typingAnswer,
        hintDelaysKey,
        hintDelaysMs,
        isPaused,
        getActiveElapsedMs,
        initialCueLength,
        initialCueRatio,
        isReadonly,
        questionKey,
    ]);
    useEffect(() => {
        if (!isReadonly) {
            if (!isPaused) inputRef.current?.focus();
            return;
        }

        if (!enableRemoteTypingSync) return;

        let socket: ReturnType<typeof io> | null = null;
        let cancelled = false;

        const connect = async () => {
            const authToken = await getAuthToken();
            if (!authToken || cancelled) return;

            socket = io(
                typeof window === "undefined"
                    ? undefined
                    : process.env.NEXT_PUBLIC_RENDER_URL,
            );

            socket.on("auth:request", () => {
                socket?.emit("auth:response", {
                    jwtToken: authToken,
                    displayName: "",
                });
            });

            socket.on("typing:input", ({ input }: { input: string }) => {
                setSyncedInput(input);
            });
        };

        connect();

        return () => {
            cancelled = true;
            socket?.disconnect();
            socket = null;
        };
    }, [enableRemoteTypingSync, isReadonly, isPaused]);

    const resetInput = (cells = input, pending = kanaComposing) => {
        if (!typingAnswer) return;
        if (pending || cells.some((character) => character !== "")) {
            attemptCountRef.current += 1;
        }
        setInput(Array(typingAnswer.length).fill(""));
        setKanaComposing("");
        kanaCommitSpansRef.current = [];
        setCurrentSelection(0);
        onChangeInput("", true);
    };

    const hintCount = manualHints
        ? Number(answerRevealed)
        : baseHintCount + timedHintCount;
    const localHintLength = manualHints
        ? answerRevealed
            ? (typingAnswer?.length ?? 0)
            : 0
        : revealedHintLength;

    const hintLength =
        isReadonly && remoteHintLength !== undefined
            ? Math.max(0, Math.min(typingAnswer?.length ?? 0, remoteHintLength))
            : localHintLength;

    const requestHint = (
        cells = input,
        cursor = currentSelection,
        pending = kanaComposing,
    ) => {
        if (
            !manualHints ||
            !typingAnswer ||
            answerRevealed ||
            completedRef.current
        )
            return;
        hintEventsRef.current.push({
            kind: "answer",
            source: "manual",
            atMs: getActiveElapsedMs(),
            position: null,
            correctBefore: cells.filter(
                (char, i) =>
                    char === typingAnswer[i] && typingAnswer[i] !== " ",
            ).length,
        });
        lastKeyWasSpaceRef.current = false;
        setAnswerRevealed(true);
        onHintChange?.(typingAnswer.length);

        // Reset mistakes that existed before the hint was revealed, including
        // incompatible unfinished romaji. Valid partial romanization remains
        // editable after the answer appears.
        if (
            shouldClearForTimedHint(
                typingAnswer,
                cells,
                typingAnswer.length,
                cursor,
                pending,
            )
        ) {
            resetInput(cells, pending);
        }
    };

    useEffect(() => {
        if (isReadonly || !typingAnswer || isPaused) return;

        onRecallProgress?.({
            attemptCount: attemptCountRef.current,
            incorrectInputCount: incorrectInputCountRef.current,
            hintCount,
            revealedHintChars: hintLength,
            assistedPositions: manualHints ? [] : undefined,
            hintEvents: manualHints ? [...hintEventsRef.current] : undefined,
            answerWasFullyRevealed: manualHints
                ? answerRevealed
                : hintLength >= typingAnswer.length,
            maxCorrectPrefixLength: maxCorrectPrefixRef.current,
            recallLatencyMs:
                firstKeyAtRef.current === null ? null : firstKeyAtRef.current,
            elapsedMs: getActiveElapsedMs(),
            ...(!manualHints
                ? summarizeAutomaticHintEvidence(
                      automaticHintEvidenceRef.current,
                      typingAnswer,
                  )
                : {}),
        });
    }, [
        typingAnswer,
        hintCount,
        hintLength,
        input,
        isReadonly,
        isPaused,
        getActiveElapsedMs,
        onRecallProgress,
        manualHints,
        answerRevealed,
    ]);

    if (!typingAnswer) return null;

    const moveToNext = (
        next: string[],
        cursor: number,
        advance: number,
        pendingRoman: string,
    ) => {
        if (completedRef.current) return;
        if (!manualHints)
            recordAutomaticHintInput(
                automaticHintEvidenceRef.current,
                typingAnswer,
                next,
                cursor,
                advance,
            );
        // Kana combinations such as ちゃ may confirm two cells at once.
        for (let offset = 0; offset < advance; offset++) {
            if (next[cursor + offset] !== typingAnswer[cursor + offset])
                incorrectInputCountRef.current += 1;
        }
        const nextIndex = cursor + advance;
        const nextCorrectPrefixLength = correctPrefixLength(next, typingAnswer);
        if (nextCorrectPrefixLength > maxCorrectPrefixRef.current) {
            maxCorrectPrefixRef.current = nextCorrectPrefixLength;
            lastCorrectProgressAtRef.current = getActiveElapsedMs();
        }
        // Invalid keys in revealed cells are ignored before editing, so
        // entering a hinted answer never resets previously correct input.

        // Kana cells may be edited out of order. A wrong answer is only
        // evaluated after all cells are filled, not at the first mistake
        // or merely because the cursor reached the last position.
        const needsMoreInput = isKanaAnswer
            ? next.some((character) => character === "")
            : nextIndex < typingAnswer.length &&
              !(manualHints && next.join("") === typingAnswer);
        if (needsMoreInput) {
            setCurrentSelection(Math.min(typingAnswer.length - 1, nextIndex));
            onChangeInput(next.join("") + pendingRoman);
            return true;
        } else {
            const result = next.join("");
            if (result === typingAnswer) {
                completedRef.current = true;
                const automaticEvidence = manualHints
                    ? null
                    : summarizeAutomaticHintEvidence(
                          automaticHintEvidenceRef.current,
                          typingAnswer,
                      );
                const finalCueRatio =
                    automaticEvidence?.finalCueRatio ??
                    hintLength / Math.max(1, typingAnswer.length);
                const outcome =
                    learningMode === "encoding"
                        ? "encoding"
                        : (automaticEvidence?.answerWasFullyRevealed ??
                            finalCueRatio >= 1)
                          ? "relearned"
                          : finalCueRatio === 0
                            ? "free_recall"
                            : "cued_recall";
                const observation: RecallObservation = {
                    success: true,
                    answerLength: typingAnswer.length,
                    outcome,
                    finalCueRatio,
                    initialCueRatio,
                    additionalHintCount: manualHints
                        ? hintCount
                        : timedHintCount,
                    answerWasFullyRevealed: manualHints
                        ? answerRevealed
                        : hintLength >= typingAnswer.length,
                    assistedPositions: manualHints ? [] : undefined,
                    hintEvents: manualHints
                        ? [...hintEventsRef.current]
                        : undefined,
                    firstAttemptCorrect:
                        attemptCountRef.current === 1 &&
                        incorrectInputCountRef.current === 0 &&
                        finalCueRatio === 0,
                    attemptCount: attemptCountRef.current,
                    incorrectInputCount: incorrectInputCountRef.current,
                    hintCount,
                    revealedHintChars: hintLength,
                    maxCorrectPrefixLength: maxCorrectPrefixRef.current,
                    recallLatencyMs:
                        firstKeyAtRef.current === null
                            ? null
                            : firstKeyAtRef.current,
                    elapsedMs: getActiveElapsedMs(),
                    ...automaticEvidence,
                };
                // The outgoing slide snapshots the DOM before the next question mounts.
                if (isKanaAnswer && answer !== typingAnswer) {
                    flushSync(() => {
                        setInput(next);
                        setKanaComposing("");
                        setCurrentSelection(-1);
                    });
                }
                onRecallComplete?.(observation);
                onSuccess(result);
                if (!isKanaAnswer || answer === typingAnswer) {
                    setInput(Array(typingAnswer.length).fill(""));
                    setCurrentSelection(0);
                }
                setKanaComposing("");
                kanaCommitSpansRef.current = [];
                console.log("bombStatus", bombStatus);
                setTimedHintCount(0);
                setRevealedHintLength(initialCueLength);
                onChangeInput("");

                if (isSoundEffectsEnabled()) {
                    const audio = new Audio("/Blip_select_36.wav");
                    audio.volume = 1;
                    audio.play().catch(() => {
                        console.log(
                            "Audio playback prevented by browser policy.",
                        );
                    });
                }
            } else {
                if (isKanaAnswer) {
                    resetInput(next, pendingRoman);
                    return;
                }
                console.log("Wrong answer. Query:", result);
                if (manualHints) {
                    attemptCountRef.current += 1;
                    setCurrentSelection(
                        next.findIndex((char, i) => char !== typingAnswer[i]),
                    );
                    onChangeInput(next.join(""));
                    setInput([]);
                    setCurrentSelection(0);
                    onChangeInput("", true);
                } else {
                    // Reaching the last cell out of order does not constitute
                    // a complete attempt when other answer cells are blank.
                    const complete = typingAnswer
                        .split("")
                        .every(
                            (character, index) =>
                                character === " " || Boolean(next[index]),
                        );
                    if (complete) resetInput(next, pendingRoman);
                    else resetInput([], "");
                }
            }
        }
    };

    function consumeInput(element: HTMLInputElement) {
        const text = element.value;
        element.value = "";
        if (!typingAnswer || completedRef.current || isPaused) return;

        let cells = input;
        let cursor = currentSelection;
        let pending = kanaComposing;
        for (const character of text) {
            const key = normalizeKanaKey(character, typingAnswer[cursor]);
            if (shouldIgnoreNonSpaceAtSpace(typingAnswer, cursor, key))
                continue;
            if (manualHints) {
                if (key === " " && lastKeyWasSpaceRef.current) {
                    requestHint(cells, cursor, pending);
                    return;
                }
                lastKeyWasSpaceRef.current = key === " ";
                if (key === " " && isKanaAnswer && typingAnswer[cursor] !== " ")
                    continue;
            }

            const hint = manualHints
                ? answerRevealed
                    ? typingAnswer.length
                    : 0
                : Math.max(hintLength, revealedHintLengthRef.current);
            if (
                shouldIgnoreIncorrectHintKey(
                    typingAnswer,
                    cursor,
                    pending,
                    key,
                    hint,
                )
            )
                continue;
            firstKeyAtRef.current ??= getActiveElapsedMs();

            let advance = 1;
            if (isKanaAnswer) {
                const edit = editKanaCell(
                    typingAnswer,
                    cells,
                    cursor,
                    pending,
                    key,
                );
                if (!edit.accepted) {
                    resetInput(cells, pending);
                    return;
                }
                pending = edit.composing;
                setKanaComposing(pending);
                if (!edit.advance) {
                    onChangeInput(cells.join("") + pending);
                    continue;
                }
                cells = edit.cells;
                advance = edit.advance;
            } else {
                if (key === " " && typingAnswer[cursor] !== " ") continue;
                cells = [...cells];
                cells[cursor] = normalizeTypingInput(typingAnswer[cursor], key);
            }
            setInput(cells);
            if (!moveToNext(cells, cursor, advance, pending)) return;
            cursor = Math.min(typingAnswer.length - 1, cursor + advance);
        }
    }

    const displayInput = isReadonly
        ? enableRemoteTypingSync && currentInput === ""
            ? syncedInput
            : currentInput
        : input.join("");
    const displayChars = isReadonly
        ? [...displayInput].map((char, index) =>
              normalizeTypingInput(typingAnswer[index], char),
          )
        : input;
    const remoteKanaProgress =
        isKanaAnswer && isReadonly
            ? decodeKanaProgress(typingAnswer, displayInput)
            : null;
    const confirmedKana = remoteKanaProgress?.committed ?? input.join("");
    const composingKana = remoteKanaProgress?.composing ?? kanaComposing;

    const activeValue = input[currentSelection];
    const previousValue = input[currentSelection - 1];
    const activeHint =
        isKanaAnswer && kanaComposing
            ? Array.from(
                  kanaCompositionLayout(
                      typingAnswer,
                      currentSelection,
                      kanaComposing,
                      hintLength,
                  ).hintRoman.slice(kanaComposing.length),
              ).join(" ")
            : currentSelection < hintLength
              ? typingAnswer[currentSelection]
              : "";
    const typingStatus =
        inputFocused && !isReadonly && !isPaused
            ? [
                  !activeValue &&
                      !kanaComposing &&
                      previousValue?.trim() &&
                      `${currentSelection}文字目、${previousValue}`,
                  `${currentSelection + 1}文字目`,
                  kanaComposing
                      ? `ローマ字 ${Array.from(kanaComposing).join(" ")}`
                      : activeValue?.trim() ||
                        (typingAnswer[currentSelection] === " "
                            ? "空白"
                            : "未入力"),
                  activeHint?.trim() && `ヒント ${activeHint}`,
              ]
                  .filter(Boolean)
                  .join("、")
            : "";

    const selectKanaIndex = (index: number) => {
        if (
            completedRef.current ||
            isReadonly ||
            index < 0 ||
            index >= typingAnswer.length
        )
            return;
        if (index !== currentSelection) {
            setCurrentSelection(index);
            // The roman prefix belongs to its original cell. Changing the
            // selected cell cancels only that unfinished prefix, not any
            // previously confirmed answer cells.
            if (kanaComposing) {
                setKanaComposing("");
                onChangeInput(input.join(""));
            }
        }
        inputRef.current?.focus();
    };

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col items-center">
                <div
                    id={promptId}
                    data-question-slide-width
                    className="font-bold font-serif text-xl text-center w-fit border border-(--color-border) px-2 rounded-lg py-1"
                    data-cursor="text"
                >
                    {prompt}
                </div>
            </div>
            {masteryProgress}
            <div role="status" className="sr-only">
                {typingStatus}
            </div>
            <div className="w-full flex justify-center">
                <div
                    data-question-slide-width
                    className="w-fit relative rounded-lg border border-(--color-border) p-1 overflow-clip gap-y-3 flex-wrap font-serif flex justify-start"
                    onClick={() => {
                        if (!isReadonly) inputRef.current?.focus();
                    }}
                    onKeyDown={(e) => {
                        if (imeActive.current || e.nativeEvent.isComposing)
                            return;
                        if (completedRef.current) return;
                        if (isKanaAnswer) {
                            if (
                                e.key === "ArrowLeft" ||
                                e.key === "ArrowRight"
                            ) {
                                e.preventDefault();
                                const direction =
                                    e.key === "ArrowLeft" ? -1 : 1;
                                selectKanaIndex(
                                    nextKanaCursor(
                                        currentSelection,
                                        direction,
                                        typingAnswer.length,
                                    ),
                                );
                                return;
                            }
                            if (e.key === "Backspace") {
                                e.preventDefault();
                                if (kanaComposing) {
                                    const pending = kanaComposing.slice(0, -1);
                                    setKanaComposing(pending);
                                    onChangeInput(input.join("") + pending);
                                } else {
                                    const target =
                                        input[currentSelection] !== ""
                                            ? currentSelection
                                            : Math.max(0, currentSelection - 1);
                                    const next = [...input];
                                    next[target] = "";
                                    setInput(next);
                                    setCurrentSelection(target);
                                    onChangeInput(next.join(""));
                                }
                                return;
                            }
                        }
                        if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setCurrentSelection(
                                Math.max(0, currentSelection - 1),
                            );
                        }
                        if (e.key === "ArrowRight") {
                            e.preventDefault();
                            setCurrentSelection(
                                Math.min(
                                    typingAnswer.length - 1,
                                    currentSelection + 1,
                                ),
                            );
                        }
                        if (e.key === "Backspace") {
                            e.preventDefault();
                            const next = [...input];
                            if (next[currentSelection]) {
                                next[currentSelection] = "";
                                setInput(next);
                                onChangeInput(next.join(""));
                                return;
                            }
                            const prev = currentSelection - 1;
                            if (prev >= 0) {
                                next[prev] = "";
                                setInput(next);
                                setCurrentSelection(prev);
                            }
                            onChangeInput(next.join(""));
                        }
                    }}
                >
                    {isKanaAnswer ? (
                        <KanaTypingBoxes
                            answer={typingAnswer}
                            surface={answer}
                            confirmed={confirmedKana}
                            cells={isReadonly ? undefined : input}
                            composing={composingKana}
                            activeIndex={currentSelection}
                            hintLength={hintLength}
                            readonly={isReadonly}
                            onSelect={selectKanaIndex}
                        />
                    ) : (
                        [...typingAnswer].map((char, index) => {
                            const isSelected =
                                !isReadonly && index === currentSelection;
                            if (char === " ")
                                return (
                                    <button
                                        key={index}
                                        type="button"
                                        aria-disabled={isReadonly || undefined}
                                        aria-label={`${index + 1}文字目、空白`}
                                        className={`relative cursor-text z-20 font-bold font-serif w-4 h-16 active:scale-95 rounded-sm text-2xl transition-all p-1 duration-150 ease-etb ${isSelected ? "bg-(--color-border)" : ""}`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (currentInput === null)
                                                setCurrentSelection(index);
                                            inputRef.current?.focus();
                                        }}
                                    >
                                        <div className="flex items-center justify-center h-full w-full" />
                                    </button>
                                );
                            return (
                                <button
                                    key={index}
                                    type="button"
                                    aria-disabled={isReadonly || undefined}
                                    aria-label={[
                                        `${index + 1}文字目`,
                                        displayChars?.[index] || "未入力",
                                        index < hintLength && `ヒント ${char}`,
                                    ]
                                        .filter(Boolean)
                                        .join("、")}
                                    className={`relative cursor-text z-20 font-bold font-serif w-8 h-16 rounded-sm text-3xl transition-all p-1 duration-150 ease-etb ${isSelected ? "bg-(--color-border)" : ""} ${currentInput == null ? "active:scale-95" : ""}`}
                                    data-cursor="button"
                                    data-cursor-shape={
                                        currentInput === null ? "1" : "2"
                                    }
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (currentInput === null)
                                            setCurrentSelection(index);
                                        inputRef.current?.focus();
                                    }}
                                >
                                    {(manualHints
                                        ? answerRevealed
                                        : index < hintLength) && (
                                        <div className="absolute inset-1 pointer-events-none opacity-25 border-b border-(--color-border) flex items-center justify-center">
                                            {displayTypingCharacter(char)}
                                        </div>
                                    )}
                                    <div className="relative border-b border-(--color-border) flex items-center justify-center h-full w-full">
                                        {displayTypingCharacter(
                                            displayChars?.[index] ?? "",
                                        )}
                                    </div>
                                </button>
                            );
                        })
                    )}
                    {!isReadonly && (
                        <input
                            ref={inputRef}
                            onCompositionStart={() => {
                                imeActive.current = true;
                            }}
                            onCompositionEnd={(event) => {
                                imeActive.current = false;
                                consumeInput(event.currentTarget);
                            }}
                            onChange={(event) => {
                                if (
                                    !imeActive.current &&
                                    !(event.nativeEvent as InputEvent)
                                        .isComposing
                                )
                                    consumeInput(event.currentTarget);
                            }}
                            onBlur={() => setInputFocused(false)}
                            onFocus={() => {
                                setInputFocused(true);
                                setTimeout(() => {
                                    inputRef.current?.scrollIntoView({
                                        behavior: "smooth",
                                        block: "center",
                                    });
                                }, 300);
                            }}
                            className="absolute inset-0 w-full h-full opacity-[0.01] z-10"
                            aria-label={
                                isKanaAnswer
                                    ? "ローマ字で日本語の回答を入力"
                                    : "英数字で回答を入力"
                            }
                            aria-describedby={promptId}
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            spellCheck={false}
                            inputMode="text"
                            enterKeyHint="next"
                        />
                    )}
                </div>
            </div>
        </div>
    );
}

export default function TypingView(props: Parameters<typeof TypingAttempt>[0]) {
    return (
        <TypingAttempt
            key={JSON.stringify([
                props.prompt,
                props.typingAnswer,
                props.currentInput === null,
                props.learningMode,
                props.initialCueRatio,
                props.hasDuplicatePrompt,
            ])}
            {...props}
        />
    );
}
