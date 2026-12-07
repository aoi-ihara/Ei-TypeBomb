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
                className={`min-w-0 w-full wrap-anywhere ${expanded ? "line-clamp-none whitespace-pre-wrap" : "line-clamp-3 whitespace-normal"}`}
                data-room-explanation
                data-cursor="text"
            >
                {expanded
                    ? explanation
                    : explanation.replace(/(?:\r\n|\r|\n)+/g, " ")}
            </div>
            <Button
                type="button"
                variant="text"
                iconName={expanded ? "chevronUp" : "chevronDown"}
                aria-controls={explanationId}
                aria-expanded={expanded}
                onClick={() => setExpanded((previous) => !previous)}
            >
                {expanded ? "閉じる" : "もっと見る"}
            </Button>
        </>
    );
}
