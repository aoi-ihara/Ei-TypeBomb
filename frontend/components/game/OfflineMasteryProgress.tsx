"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    type AnswerModeResult,
    type ItemMemoryState,
    type MasteryProgress,
} from "@/lib/playground/memory";

import RoomMasteryBar from "@/components/rooms/RoomMasteryBar";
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
    const [display, setDisplay] = useState(() => ({
        active: 0,
        gradients: [gradient, gradient],
    }));

    useEffect(() => {
        latestGradient.current = gradient;
    }, [gradient]);

    useEffect(() => {
        const timer = window.setInterval(() => {
            if (document.hidden) return;
            const nextGradient = latestGradient.current;
            setDisplay((previous) => {
                const current = previous.gradients[previous.active];
                if (current === nextGradient) return previous;
                const next = 1 - previous.active;
                const gradients = [...previous.gradients];
                gradients[next] = nextGradient;
                return { active: next, gradients };
            });
        }, REFRESH_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, []);

    return (
        <RoomMasteryBar
            mastery={{ gradient, progress }}
            className="flex h-2 rounded-full bg-(--color-background-secondary)"
            crossfade={display}
        />
    );
}
