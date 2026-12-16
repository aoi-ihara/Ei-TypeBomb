"use client";

import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";

const copyFeedback = {
    copied: { iconName: "check", message: "出題診断をコピーしました。" },
    empty: { iconName: "x", message: "コピーできる出題診断がまだありません。" },
    failed: {
        iconName: "x",
        message:
            "コピーできませんでした。ブラウザの権限を確認して再試行してください。",
    },
} as const;

export default function LearningDiagnosticCopy({
    getDiagnostic,
    iconOnly = true,
}: {
    getDiagnostic: () => string | null;
    iconOnly?: boolean;
}) {
    const [result, setResult] = useState<keyof typeof copyFeedback | null>(
        null,
    );
    const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
        undefined,
    );

    useEffect(() => () => clearTimeout(resetTimer.current), []);

    const copy = async () => {
        try {
            const json = getDiagnostic();
            if (!json) {
                setResult("empty");
                return;
            }
            await navigator.clipboard.writeText(json);
            setResult("copied");
        } catch {
            setResult("failed");
        } finally {
            clearTimeout(resetTimer.current);
            resetTimer.current = setTimeout(() => setResult(null), 3000);
        }
    };

    const feedback = result && copyFeedback[result];
    const defaultIcon = iconOnly ? "activity" : "clipboardPen";
    const buttonProps = iconOnly
        ? {
              "aria-label": "診断",
              className: "w-10 shrink-0",
              padding: "small" as const,
          }
        : { className: "w-full", children: "出題診断をコピー" };

    return (
        <>
            <Button
                {...buttonProps}
                onClick={copy}
                iconName={feedback?.iconName ?? defaultIcon}
            />
            {feedback && (
                <p role="status" className="sr-only">
                    {feedback.message}
                </p>
            )}
        </>
    );
}
