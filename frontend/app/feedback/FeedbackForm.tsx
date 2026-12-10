"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import {
    captureFeedbackSurveyDismissed,
    captureFeedbackSurveySent,
    captureFeedbackSurveyShown,
    createFeedbackSubmissionId,
} from "@/lib/analytics/feedback-survey";

export default function FeedbackForm() {
    const [feedback, setFeedback] = useState("");
    const [submitted, setSubmitted] = useState(false);
    const hasSubmitted = useRef(false);

    useEffect(() => {
        let shown = false;
        // Delay capture until the development Strict Mode setup/cleanup pass finishes.
        const timer = window.setTimeout(() => {
            shown = true;
            captureFeedbackSurveyShown();
        }, 0);

        const dismiss = () => {
            if (shown && !hasSubmitted.current) captureFeedbackSurveyDismissed();
            shown = false;
        };
        const handlePageHide = (event: PageTransitionEvent) => {
            if (!event.persisted) dismiss();
        };
        window.addEventListener("pagehide", handlePageHide);

        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("pagehide", handlePageHide);
            dismiss();
        };
    }, []);

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const content = feedback.trim();
        if (!content || hasSubmitted.current) return;

        captureFeedbackSurveySent(content, createFeedbackSubmissionId());
        hasSubmitted.current = true;
        setFeedback("");
        setSubmitted(true);
    };

    if (submitted) {
        return (
            <>
                <p role="status" data-cursor="text">
                    フィードバックを送信しました。ありがとうございます。
                </p>
                <Button href="/" variant="primary" className="w-full">
                    ホームに戻る
                </Button>
            </>
        );
    }

    return (
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <Input
                variant="textarea"
                label="フィードバック"
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
            />
            <div className="button-group">
                <Button href="/" variant="text" className="w-full">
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
    );
}
