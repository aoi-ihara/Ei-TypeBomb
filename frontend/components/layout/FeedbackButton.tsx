"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Dialog from "@/components/ui/Dialog";
import Input from "@/components/ui/Input";
import {
    captureFeedbackSurveyDismissed,
    captureFeedbackSurveySent,
    captureFeedbackSurveyShown,
    createFeedbackSubmissionId,
} from "@/lib/analytics/feedback-survey";

export default function FeedbackButton() {
    const [open, setOpen] = useState(false);
    const [feedback, setFeedback] = useState("");
    const [submitted, setSubmitted] = useState(false);
    const submissionId = useRef<string | null>(null);
    const hasSubmitted = useRef(false);

    const openFeedback = () => {
        setFeedback("");
        setSubmitted(false);
        hasSubmitted.current = false;
        submissionId.current = createFeedbackSubmissionId();
        captureFeedbackSurveyShown();
        setOpen(true);
    };

    const closeFeedback = useCallback(() => {
        setOpen(false);
        if (submissionId.current && !hasSubmitted.current) {
            captureFeedbackSurveyDismissed();
        }
        submissionId.current = null;
    }, []);

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const content = feedback.trim();
        if (!content || hasSubmitted.current) return;

        const id = submissionId.current ?? createFeedbackSubmissionId();
        submissionId.current = id;
        captureFeedbackSurveySent(content, id);
        hasSubmitted.current = true;
        setFeedback("");
        setSubmitted(true);
    };

    return (
        <>
            <Button
                variant="text"
                padding="small"
                alignment="left"
                iconName="comment"
                className="w-fit shrink-0 sm:w-full"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={openFeedback}
            >
                フィードバック
            </Button>
            <Dialog
                open={open}
                onClose={closeFeedback}
                title="フィードバック"
                description="Ei-TypeBombについて、気になったことや改善してほしいことを自由に書いてください。"
                size="middle"
                alignment="vertical"
            >
                {submitted ? (
                    <>
                        <p className="w-full" role="status" data-cursor="text">
                            フィードバックを送信しました。ありがとうございます。
                        </p>
                        <Button
                            variant="primary"
                            iconName="check"
                            className="w-full"
                            onClick={closeFeedback}
                        >
                            閉じる
                        </Button>
                    </>
                ) : (
                    <form
                        className="w-full flex flex-col gap-4"
                        onSubmit={handleSubmit}
                    >
                        <Input
                            variant="textarea"
                            label="フィードバック"
                            value={feedback}
                            onChange={(event) => setFeedback(event.target.value)}
                        />
                        <div className="button-group">
                            <Button
                                variant="text"
                                className="w-full"
                                onClick={closeFeedback}
                            >
                                キャンセル
                            </Button>
                            <Button
                                type="submit"
                                variant="primary"
                                iconName="send"
                                className="w-full"
                                disabled={!feedback.trim()}
                            >
                                送信
                            </Button>
                        </div>
                    </form>
                )}
            </Dialog>
        </>
    );
}
