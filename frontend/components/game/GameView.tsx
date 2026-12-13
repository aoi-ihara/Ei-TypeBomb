"use client";

import type {
    InputChangeHandler,
    SelectionAnswerHandler,
} from "@/lib/recall-types";

import {
    getOnlineStudyFormat,
    type StudyAnswer,
} from "../../../backend/shared/study-formats";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import SlideTransition from "@/components/layout/SlideTransition";
import { getQuestionSlideDistance } from "@/components/game/question-slide-distance";
import type { ReactNode, Ref } from "react";
import ItemView from "@/components/recall/ItemView";
import UsersView from "@/components/game/UsersView";
import Button from "@/components/ui/Button";
import PlayAgainButton from "@/components/game/PlayAgainButton";
import type { GameBomb, Item, Position, Room, User } from "@/type";
import type {
    LearningMode,
    RecallObservation,
    RecallProgress,
} from "@/lib/playground/memory";
import {
    answerModeFromFormat,
    getEffectiveAnswerMode,
    type OfflineAnswerMode,
} from "@/lib/answer-mode";
import { getRoomItems } from "@/lib/item";
import GameNotice, { type GameNoticeProps } from "@/components/game/GameNotice";
import { GameInstructions } from "@/components/game/GameInstructions";

type Props = {
    room: Room | null;
    users: User[];
    positions: Position[];
    userId: string | null;
    currentTurn: number;
    bombStatus: number;
    currentItem: Item | null;
    itemPresentationKey?: number | string;
    slideQuestion?: boolean;
    bombs?: GameBomb[];
    loserIds?: string[];
    loserNames?: string[];
    currentInput: string;
    remoteHintLength?: number;
    onHintChange?: (length: number) => void;
    failureCount?: number;
    isStarted: boolean;
    isSpectator?: boolean;
    serverError?: string | null;
    connection?: "reconnecting" | "failed" | null;
    notice?: GameNoticeProps;
    result: boolean | null;
    bombRef?: Ref<HTMLDivElement>;
    explosionLayer?: ReactNode;
    resultExtraActions?: ReactNode;
    preGameContent?: ReactNode;
    masteryProgress?: ReactNode;
    onSuccess: (answer: StudyAnswer) => void;
    onChangeInput: InputChangeHandler;
    onPlayAgain: () => void;
    onCreateRoom: () => void;
    onJoin?: () => void;
    onWatch?: () => void;
    onStartGame?: () => void;
    onLeave?: () => void;
    onBack?: () => void;
    enableRemoteTypingSync?: boolean;
    learningMode?: LearningMode;
    initialCueRatio?: number;
    cueSteps?: number[];
    hintDelaysMs?: number[] | null;
    onRecallProgress?: (progress: RecallProgress) => void;
    onRecallComplete?: (observation: RecallObservation) => void;
    stopRecommended?: boolean;
    soloMode?: boolean;
    reserveTopSpace?: boolean;
    isPaused?: boolean;
    answerMode: OfflineAnswerMode;
    choiceOptions?: string[];
    onSelectionAnswer?: SelectionAnswerHandler;
    onResume?: () => void;
    onStop?: () => void;
};

export default function GameView({
    room,
    users,
    positions,
    userId,
    currentTurn,
    bombStatus,
    currentItem,
    itemPresentationKey = 0,
    slideQuestion = false,
    bombs,
    loserIds,
    loserNames,
    currentInput,
    remoteHintLength,
    onHintChange,
    failureCount,
    isStarted,
    isSpectator = false,
    serverError = null,
    connection = null,
    notice,
    result,
    bombRef,
    explosionLayer,
    resultExtraActions,
    preGameContent,
    masteryProgress,
    onSuccess,
    onChangeInput,
    onPlayAgain,
    onCreateRoom,
    onJoin,
    onWatch,
    onStartGame,
    onLeave,
    onBack,
    enableRemoteTypingSync = true,
    learningMode,
    initialCueRatio,
    cueSteps,
    hintDelaysMs,
    onRecallProgress,
    onRecallComplete,
    stopRecommended = false,
    soloMode = false,
    reserveTopSpace = true,
    isPaused = false,
    answerMode,
    choiceOptions,
    onSelectionAnswer,
    onResume,
    onStop,
}: Readonly<Props>) {
    const roomTitle = (
        <>
            {onBack && (
                <Button
                    variant="text"
                    aria-label="戻る"
                    iconName="chevronLeft"
                    padding="small"
                    className="w-fit shrink-0"
                    onClick={onBack}
                />
            )}
            <span
                className="min-w-0 truncate font-bold font-mono text-2xl"
                data-cursor="text"
            >
                {room?.title}
            </span>
        </>
    );
    const currentTurnUser = users[currentTurn] as User | undefined;
    const isReconnecting = room !== null && connection !== null;
    const isParticipant = users.some((user) => user.id === userId);
    const isOnlineWaiting =
        !soloMode &&
        isParticipant &&
        !isStarted &&
        !preGameContent &&
        !!room &&
        !serverError;
    const waitingItems = isOnlineWaiting ? getRoomItems(room) : [];
    const isOnlineSelection =
        !soloMode &&
        isStarted &&
        currentItem !== null &&
        answerMode !== "card" &&
        getEffectiveAnswerMode(currentItem, answerMode) === "selection";
    const isCompactOnlineSelection =
        isOnlineSelection && (!isParticipant || currentTurnUser?.id !== userId);
    const questionHeight = isCompactOnlineSelection
        ? "shrink-0"
        : isOnlineSelection
          ? "flex-1 min-h-min"
          : "h-full";
    const hasDuplicatePrompt =
        currentItem?.type === "typed_recall" &&
        getRoomItems(room).filter(
            (item) =>
                item.type === "typed_recall" &&
                item.prompt === currentItem.prompt,
        ).length > 1;
    const roomHasSpace =
        typeof room?.maxPlayers === "number" &&
        room.maxPlayers > 0 &&
        users.length < room.maxPlayers;

    const activeGameRef = useRef<HTMLDivElement>(null);
    const triggerFailAnimation = useCallback(() => {
        const element = activeGameRef.current;
        if (!element) return;

        // Rewind an in-flight shake so consecutive errors each give feedback.
        const animations = element.getAnimations();
        if (
            animations.length > 0 &&
            element.classList.contains("wrong-answer")
        ) {
            animations.forEach((animation) => {
                animation.currentTime = 0;
            });
        } else {
            element.classList.remove("wrong-answer");
            // Restart the animation when a previous run has already finished.
            void element.offsetWidth;
            element.classList.add("wrong-answer");
        }
    }, []);

    const failureKey = `${currentItem?.id ?? ""}:${currentTurn}:${itemPresentationKey}`;
    const previousFailureRef = useRef({
        count: failureCount ?? 0,
        key: failureKey,
    });
    useEffect(() => {
        const previous = previousFailureRef.current;
        // Remote wrong-answer notifications should shake the whole question
        // as well, but never shake a newly presented word.
        if (
            previous.key === failureKey &&
            (failureCount ?? 0) > previous.count &&
            currentTurnUser?.id !== userId
        )
            triggerFailAnimation();
        previousFailureRef.current = {
            count: failureCount ?? 0,
            key: failureKey,
        };
    }, [
        failureCount,
        failureKey,
        currentTurnUser?.id,
        userId,
        triggerFailAnimation,
    ]);

    // A newly presented word should not inherit the previous word's shake.
    useLayoutEffect(() => {
        activeGameRef.current?.classList.remove("wrong-answer");
    }, [failureKey]);

    // The slide viewport spans the game area on every screen size. Keep
    // the resting question and progress bar constrained independently.
    const fullWidthQuestion =
        soloMode && isStarted && currentItem !== null && !!room && !serverError;
    const turnNotice = currentTurnUser
        ? currentTurnUser.id === userId
            ? "あなたの番です"
            : `${currentTurnUser.displayName}の番です`
        : "";
    const questionContent =
        currentItem === null ? null : (
            <div
                data-question-slide-content
                className={`flex ${questionHeight} ${fullWidthQuestion ? "px-4" : soloMode ? "" : "animate-appear"} items-center justify-center flex-col gap-2 w-full`}
            >
                {!soloMode && turnNotice && (
                    <div
                        className="font-bold text-xl px-2 pt-1 pb-1 w-fit flex"
                        data-cursor="text"
                        aria-hidden="true"
                    >
                        {turnNotice}
                    </div>
                )}
                <ItemView
                    key={`${currentItem.id}:${currentTurn}:${itemPresentationKey}`}
                    item={currentItem}
                    items={getRoomItems(room)}
                    answerMode={answerMode}
                    choiceOptions={choiceOptions}
                    distractorConfig={room?.distractorConfig}
                    allowSelectionHint={soloMode}
                    choiceVariant={soloMode ? "default" : "primary"}
                    onSelectionAnswer={(
                        correct,
                        hadMistake,
                        responseMs,
                        usedHint,
                    ) => {
                        if (userId !== currentTurnUser?.id) return;
                        if (!correct) triggerFailAnimation();
                        onSelectionAnswer?.(
                            correct,
                            hadMistake,
                            responseMs,
                            usedHint,
                        );
                    }}
                    remoteHintLength={remoteHintLength}
                    onHintChange={onHintChange}
                    hasDuplicatePrompt={hasDuplicatePrompt}
                    bombStatus={bombStatus}
                    onSuccess={onSuccess}
                    onChangeInput={(input, failed, feedback) => {
                        if (userId !== currentTurnUser?.id) return;
                        if (failed || feedback === "timed-hint-reset")
                            triggerFailAnimation();
                        onChangeInput(input, failed, feedback);
                    }}
                    currentInput={
                        result !== null
                            ? ""
                            : userId === currentTurnUser?.id && !isReconnecting
                              ? null
                              : currentInput
                    }
                    enableRemoteTypingSync={enableRemoteTypingSync}
                    learningMode={learningMode}
                    initialCueRatio={initialCueRatio}
                    cueSteps={cueSteps}
                    hintDelaysMs={hintDelaysMs}
                    onRecallProgress={onRecallProgress}
                    onRecallComplete={onRecallComplete}
                    isPaused={isPaused}
                />
            </div>
        );

    const activeGame =
        currentItem === null ? (
            <div
                className="font-mono w-fit font-bold text-2xl"
                data-cursor="text"
            >
                ゲーム開始
            </div>
        ) : (
            <div
                ref={activeGameRef}
                className={`flex ${questionHeight} items-center justify-center flex-col gap-2 w-full`}
                onAnimationEnd={(event) => {
                    if (
                        event.target === event.currentTarget &&
                        event.animationName === "wrongAnswer"
                    )
                        event.currentTarget.classList.remove("wrong-answer");
                }}
            >
                {fullWidthQuestion && masteryProgress ? (
                    <div className="w-full max-w-3xl px-4">
                        {masteryProgress}
                    </div>
                ) : (
                    masteryProgress
                )}
                {soloMode ? (
                    <SlideTransition
                        transitionKey={itemPresentationKey}
                        enabled={slideQuestion && !isPaused}
                        contentClassName="max-w-3xl"
                        getDistance={getQuestionSlideDistance}
                    >
                        {questionContent}
                    </SlideTransition>
                ) : (
                    questionContent
                )}
            </div>
        );

    return (
        <div
            className={`flex flex-col ${soloMode ? "" : "md:flex-row"} ${isOnlineSelection || isOnlineWaiting ? "min-h-0 overflow-y-auto" : ""} w-full h-full`}
        >
            {!soloMode && (
                <div role="status" className="sr-only">
                    {isStarted && currentItem ? turnNotice : ""}
                </div>
            )}
            {explosionLayer}
            {notice && <GameNotice {...notice} />}

            {(isPaused || result !== null) && (
                <div className="bomb-result-enter fixed flex items-center flex-col gap-4 justify-center bg-(--color-background)/75 z-1 top-0 left-0 w-screen h-screen">
                    <div className="w-full max-w-sm px-4 flex flex-col gap-4 items-center animate-appear">
                        <div
                            data-cursor="text"
                            className="font-bold text-4xl text-center wrap-break-words"
                        >
                            {isPaused
                                ? "一時停止"
                                : loserNames?.length
                                  ? `${loserNames.join(", ")}の負け`
                                  : "相手の負け"}
                        </div>
                        {isPaused ? (
                            <>
                                <Button
                                    iconName="play"
                                    className="w-full"
                                    variant="primary"
                                    onClick={onResume}
                                >
                                    再開
                                </Button>
                                <Button
                                    iconName="rotateCcw"
                                    className="w-full"
                                    onClick={onPlayAgain}
                                >
                                    もう一度プレイ
                                </Button>
                            </>
                        ) : stopRecommended && onStop ? (
                            <>
                                <Button
                                    iconName="check"
                                    className="w-full"
                                    variant="primary"
                                    onClick={onStop}
                                >
                                    ここで一区切り
                                </Button>
                                <Button
                                    iconName="rotateCcw"
                                    className="w-full"
                                    onClick={onPlayAgain}
                                >
                                    続ける
                                </Button>
                            </>
                        ) : (
                            <PlayAgainButton
                                iconName="rotateCcw"
                                className="w-full"
                                variant="primary"
                                onClick={onPlayAgain}
                            />
                        )}
                        <Button
                            iconName="plus"
                            className="w-full"
                            onClick={onCreateRoom}
                        >
                            セットを作成
                        </Button>
                        {resultExtraActions}
                        {onBack && (
                            <Button
                                variant="text"
                                iconName="chevronLeft"
                                onClick={onBack}
                            >
                                セットへ戻る
                            </Button>
                        )}
                    </div>
                </div>
            )}

            <div
                className={`${soloMode ? "mx-auto" : "md:order-2"} w-full ${fullWidthQuestion ? "" : "max-w-3xl px-4"} gap-4 pb-4 ${reserveTopSpace ? "pt-17" : "pt-4"} ${isCompactOnlineSelection || isOnlineWaiting ? "h-auto shrink-0 md:h-full md:shrink" : "h-full"} justify-end flex flex-col ${isOnlineSelection || isOnlineWaiting ? "min-h-min min-w-0" : ""}`}
            >
                <div
                    inert={isReconnecting || isPaused}
                    data-game-panel
                    className={`flex flex-col ${!soloMode && "bg-(--color-background-secondary)"} transition-all duration-(--duration-etb) ease-etb-game ${isOnlineSelection ? "min-h-min" : "min-h-0"} ${isReconnecting ? "opacity-50" : ""} ${soloMode ? "h-full items-center" : !room || serverError ? "h-14" : isSpectator && !isStarted ? "opacity-0 scale-95" : isCompactOnlineSelection ? "h-auto shrink-0" : isParticipant ? (isStarted ? (currentTurnUser?.id === userId ? "h-full" : "h-68") : preGameContent ? "h-full" : "h-auto shrink-0 md:max-h-full md:overflow-y-auto") : isStarted ? "h-64" : "h-14"} ${!soloMode && "rounded-2xl p-2 w-full"}`}
                >
                    {room && !serverError ? (
                        isParticipant ? (
                            <div
                                className={`flex flex-col animate-appear w-full ${isOnlineWaiting ? "shrink-0" : questionHeight}`}
                            >
                                <div
                                    className={`flex ${isOnlineWaiting ? "" : questionHeight}`}
                                >
                                    <div
                                        className={`w-full flex flex-col items-center justify-center gap-4 ${isOnlineSelection ? "min-h-min" : ""}`}
                                    >
                                        {isStarted ? (
                                            activeGame
                                        ) : preGameContent ? (
                                            preGameContent
                                        ) : (
                                            <>
                                                <div
                                                    className="gradient-text h-fit px-2 py-1 font-bold flex"
                                                    data-cursor="text"
                                                >
                                                    他のプレイヤーを待っています…
                                                </div>
                                                {isOnlineWaiting && (
                                                    <div className="w-full px-2">
                                                        <GameInstructions
                                                            online
                                                            formats={waitingItems.map(
                                                                (item) =>
                                                                    answerModeFromFormat(
                                                                        getOnlineStudyFormat(
                                                                            item,
                                                                            waitingItems,
                                                                            room.disabledFormats,
                                                                        ),
                                                                    ),
                                                            )}
                                                        />
                                                    </div>
                                                )}
                                                <div
                                                    className="rounded-lg w-48 flex"
                                                    data-cursor="button"
                                                    data-cursor-shape={
                                                        users.length < 2
                                                            ? "2"
                                                            : "0"
                                                    }
                                                >
                                                    <button
                                                        className={`items-center cursor-pointer font-bold ${users.length < 2 ? "opacity-50" : "active:scale-95"} bg-cyan-600 disabled:opacity-50 w-full justify-center py-2 rounded-lg text-white h-fit flex transition-all duration-(--duration-etb) ease-etb`}
                                                        disabled={
                                                            users.length < 2
                                                        }
                                                        onClick={onStartGame}
                                                    >
                                                        ゲームを開始
                                                    </button>
                                                </div>
                                                <div
                                                    className="rounded-lg w-48 flex"
                                                    data-cursor="button"
                                                    data-cursor-shape="1"
                                                >
                                                    <button
                                                        className="items-center text-center justify-center cursor-pointer font-bold py-2 w-full text-cyan-600 h-fit flex transition-all duration-(--duration-etb) ease-etb active:scale-95"
                                                        onClick={onLeave}
                                                    >
                                                        退出
                                                    </button>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div
                                className={`${questionHeight} w-full flex justify-center items-center`}
                            >
                                {isStarted || roomHasSpace ? (
                                    isStarted ? (
                                        activeGame
                                    ) : (
                                        !isSpectator && (
                                            <>
                                                <div className="w-full animate-appear">
                                                    <div
                                                        className="w-fit pl-4 font-bold"
                                                        data-cursor="text"
                                                    >
                                                        接続しました
                                                    </div>
                                                </div>
                                                <div className="flex gap-2 animate-appear">
                                                    <div
                                                        className="rounded-lg w-14 flex"
                                                        data-cursor="button"
                                                        data-cursor-shape="1"
                                                    >
                                                        <button
                                                            className="items-center text-center justify-center cursor-pointer font-bold py-2 w-full text-cyan-600 h-fit flex transition-all duration-(--duration-etb) ease-etb active:scale-95"
                                                            onClick={onWatch}
                                                        >
                                                            観戦
                                                        </button>
                                                    </div>
                                                    <div
                                                        className="rounded-lg w-20 flex"
                                                        data-cursor="button"
                                                        data-cursor-shape="0"
                                                    >
                                                        <button
                                                            className="items-center font-bold bg-cyan-600 w-full justify-center py-2 rounded-lg text-white h-fit flex transition-all cursor-pointer duration-(--duration-etb) ease-etb active:scale-95"
                                                            onClick={onJoin}
                                                        >
                                                            参加
                                                        </button>
                                                    </div>
                                                </div>
                                            </>
                                        )
                                    )
                                ) : (
                                    <div className="flex justify-start animate-appear w-full">
                                        <div
                                            className="font-mono w-fit pl-4 font-bold"
                                            data-cursor="text"
                                        >
                                            満員です
                                        </div>
                                    </div>
                                )}
                            </div>
                        )
                    ) : (
                        <div
                            className={`w-full h-full flex animate-appear items-center ${
                                soloMode
                                    ? "fixed inset-0 justify-center pointer-events-none"
                                    : ""
                            }`}
                        >
                            <div
                                className={`w-fit font-bold gradient-text ${
                                    soloMode ? "text-center" : "pl-4"
                                }`}
                                data-cursor="text"
                            >
                                読み込み中…
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {soloMode ? (
                <div className="absolute top-0 left-0 pl-4 pt-4 w-1/2 flex items-center">
                    {roomTitle}
                </div>
            ) : (
                <div
                    className={`w-full relative md:order-1 flex justify-center items-center ${isOnlineSelection ? "min-w-0 min-h-106 flex-1 pt-10 md:h-full md:min-h-0 md:flex-initial md:pt-0" : isOnlineWaiting ? "min-h-48 flex-1 md:h-full md:min-h-0 md:flex-initial" : "h-full"}`}
                >
                    <div className="absolute top-0 left-0 pl-4 md:pt-4 w-1/2 md:w-full flex items-center">
                        {roomTitle}
                    </div>
                    <UsersView
                        bombRef={bombRef}
                        exploded={result !== null}
                        users={users}
                        positions={positions}
                        userId={userId}
                        bombs={isStarted ? bombs : []}
                        loserIds={loserIds}
                    />
                </div>
            )}
        </div>
    );
}
