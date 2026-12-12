import type { ReactNode } from "react";
import TypingView from "@/components/recall/TypingView";
import type { TypedRecallItem } from "@/type";
import type {
    LearningMode,
    RecallObservation,
    RecallProgress,
} from "@/lib/playground/memory";

type Props = {
    item: TypedRecallItem;
    typingAnswer: string;
    currentInput: string | null;
    bombStatus: number;
    hasDuplicatePrompt?: boolean;
    onSuccess: (value: string) => void;
    onChangeInput: (
        input: string,
        failed?: boolean,
        feedback?: "timed-hint-reset",
    ) => void;
    enableRemoteTypingSync?: boolean;
    remoteHintLength?: number;
    onHintChange?: (length: number) => void;
    learningMode?: LearningMode;
    initialCueRatio?: number;
    cueSteps?: number[];
    hintDelaysMs?: number[] | null;
    onRecallProgress?: (progress: RecallProgress) => void;
    onRecallComplete?: (observation: RecallObservation) => void;
    isPaused?: boolean;
    masteryProgress?: ReactNode;
};

export default function TypedRecallView({
    item,
    typingAnswer,
    currentInput,
    bombStatus,
    hasDuplicatePrompt = false,
    onSuccess,
    onChangeInput,
    enableRemoteTypingSync = true,
    remoteHintLength,
    onHintChange,
    learningMode,
    initialCueRatio,
    cueSteps,
    hintDelaysMs,
    onRecallProgress,
    onRecallComplete,
    isPaused = false,
    masteryProgress,
}: Readonly<Props>) {
    return (
        <TypingView
            hasDuplicatePrompt={hasDuplicatePrompt}
            prompt={item.prompt}
            answer={item.answer}
            typingAnswer={typingAnswer}
            bombStatus={bombStatus}
            onSuccess={onSuccess}
            onChangeInput={onChangeInput}
            currentInput={currentInput}
            enableRemoteTypingSync={enableRemoteTypingSync}
            remoteHintLength={remoteHintLength}
            onHintChange={onHintChange}
            learningMode={learningMode}
            initialCueRatio={initialCueRatio}
            cueSteps={cueSteps}
            hintDelaysMs={hintDelaysMs}
            onRecallProgress={onRecallProgress}
            onRecallComplete={onRecallComplete}
            isPaused={isPaused}
            masteryProgress={masteryProgress}
        />
    );
}
