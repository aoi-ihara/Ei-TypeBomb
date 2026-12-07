"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";

export default function RoomExplanation({
    explanation,
}: {
    explanation: string;
}) {
    const explanationId = useId();
    const [expanded, setExpanded] = useState(false);

    return (
        <>
            <div
                id={explanationId}
                className={`wrap-anywhere ${expanded ? "whitespace-pre-wrap" : "line-clamp-3 whitespace-normal"}`}
                data-cursor="text"
            >
                {explanation}
            </div>
            <Button
                variant="text"
                iconName={expanded ? undefined : "chevronDown"}
                aria-controls={explanationId}
                aria-expanded={expanded}
                onClick={() => setExpanded((previous) => !previous)}
            >
                {expanded ? "閉じる" : "もっと見る"}
            </Button>
        </>
    );
}
