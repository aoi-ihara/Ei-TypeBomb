import type {
    InputChangeHandler,
    RecallAnswerHandler,
    SelectionAnswerHandler,
} from "@/lib/recall-types";
import type { StudyAnswer } from "../../../backend/shared/study-formats";
import TypedRecallView from "@/components/recall/TypedRecallView";
import SelectionQuestionView from "@/components/recall/SelectionQuestionView";
import Card from "@/components/recall/Card";
import {
    getEffectiveAnswerMode,
    getTypingAnswer,
    type OfflineAnswerMode,
} from "@/lib/answer-mode";
import type { Item } from "@/type";
import type {
    LearningMode,
    RecallObservation,
    RecallProgress,
} from "@/lib/playground/memory";

type Props = {
    item: Item;
    currentInput: string | null;
    bombStatus: number;
    hasDuplicatePrompt?: boolean;
    onSuccess: (answer: StudyAnswer) => void;
    choiceOptions?: string[];
    distractorConfig?: import("../../../backend/shared/distractors").DistractorConfig;
    onChangeInput: InputChangeHandler;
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
    allowSelectionHint?: boolean;
    choiceVariant?: "default" | "primary";
    items: Item[];
    answerMode: OfflineAnswerMode;
    onSelectionAnswer?: SelectionAnswerHandler;
};

export default function ItemView(props: Readonly<Props>) {
    const handleSelectionAnswer: RecallAnswerHandler = (
        isCorrect,
        hadMistake,
        responseMs,
        usedHint,
    ) => props.onSelectionAnswer?.(isCorrect, hadMistake, responseMs, usedHint);

    switch (props.item.type) {
        case "typed_recall": {
            if (props.answerMode === "card") {
                return (
                    <Card
                        item={props.item}
                        currentInput={props.currentInput}
                        isPaused={props.isPaused}
                        onAnswer={handleSelectionAnswer}
                        onSuccess={() =>
                            props.onSuccess({ format: "flashcard" })
                        }
                    />
                );
            }
            const typingAnswer =
                getEffectiveAnswerMode(props.item, props.answerMode) === "input"
                    ? getTypingAnswer(props.item)
                    : null;
            if (typingAnswer === null) {
                return (
                    <SelectionQuestionView
                        item={props.item}
                        items={props.items}
                        currentInput={props.currentInput}
                        onAnswer={handleSelectionAnswer}
                        onSuccess={(option) =>
                            props.onSuccess({
                                format: "multiple_choice",
                                option,
                            })
                        }
                        choiceOptions={props.choiceOptions}
                        distractorConfig={props.distractorConfig}
                        isPaused={props.isPaused}
                        allowHint={props.allowSelectionHint}
                        choiceVariant={props.choiceVariant}
                    />
                );
            }
            return (
                <TypedRecallView
                    typingAnswer={typingAnswer}
                    item={props.item}
                    currentInput={props.currentInput}
                    bombStatus={props.bombStatus}
                    hasDuplicatePrompt={props.hasDuplicatePrompt}
                    onSuccess={(value) =>
                        props.onSuccess({ format: "typing", value })
                    }
                    onChangeInput={props.onChangeInput}
                    enableRemoteTypingSync={props.enableRemoteTypingSync}
                    remoteHintLength={props.remoteHintLength}
                    onHintChange={props.onHintChange}
                    learningMode={props.learningMode}
                    initialCueRatio={props.initialCueRatio}
                    cueSteps={props.cueSteps}
                    hintDelaysMs={props.hintDelaysMs}
                    onRecallProgress={props.onRecallProgress}
                    onRecallComplete={props.onRecallComplete}
                    isPaused={props.isPaused}
                />
            );
        }
    }
}
