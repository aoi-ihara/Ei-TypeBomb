"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    type AnswerModeResult,
    type ItemMemoryState,
    type MasteryProgress,
} from "@/lib/playground/memory";

import { stabilityGradient } from "@/lib/playground/stability-gradient";

const REFRESH_INTERVAL_MS = 5_000;

export default function OfflineMasteryProgress({
    progress,
    itemIds,
    memories,
    answerMode,
    modes,
}: Readonly<{
    progress: MasteryProgress;
    itemIds: readonly string[];
    memories: Readonly<Record<string, ItemMemoryState>>;
    answerMode: AnswerModeResult;
    modes?: Readonly<Record<string, AnswerModeResult>>;
}>) {
    const gradient = useMemo(
        () => stabilityGradient(itemIds, memories, answerMode, modes),
        [itemIds, memories, answerMode, modes],
    );
    const latestGradient = useRef(gradient);
    latestGradient.current = gradient;
    const [display, setDisplay] = useState(() => ({
        active: 0,
        gradients: [gradient, gradient],
    }));

    useEffect(() => {
        const timer = window.setInterval(() => {
            if (document.hidden) return;
            setDisplay((previous) => {
                const current = previous.gradients[previous.active];
                if (current === latestGradient.current) return previous;
                const next = 1 - previous.active;
                const gradients = [...previous.gradients];
                gradients[next] = latestGradient.current;
                return { active: next, gradients };
            });
        }, REFRESH_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, []);

    const { total, masteredNow, masteredAfter3Hours, masteredAfter24Hours } =
        progress;
    return (
        <div
            className="relative flex w-full h-2 overflow-hidden rounded-full bg-(--color-background-secondary)"
            role="progressbar"
            aria-label="単語の記憶安定度の分布"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={total ? Math.round((masteredNow / total) * 100) : 0}
            aria-valuetext={`${masteredNow} / ${total} 語を現在習得。3時間後も ${masteredAfter3Hours} 語、24時間後も ${masteredAfter24Hours} 語は維持する予測`}
        >
            {display.gradients.map((background, index) => (
                <div
                    key={index}
                    aria-hidden="true"
                    className="absolute inset-0 transition-opacity duration-700 ease-in-out motion-reduce:transition-none"
                    style={{
                        background,
                        opacity: display.active === index ? 1 : 0,
                    }}
                />
            ))}
        </div>
    );
}
