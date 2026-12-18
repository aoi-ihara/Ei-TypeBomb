"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";

const textClass = "min-w-0 w-full wrap-anywhere";
const collapsedClass = "line-clamp-3 whitespace-normal";
const expandedClass = "line-clamp-none whitespace-pre-wrap";

function textRects(element: HTMLElement) {
    const text = element.firstChild;
    if (!text) return [];

    const range = document.createRange();
    // Measure rendered text runs so trailing whitespace does not count as a visible change.
    return Array.from(
        (text.textContent ?? "").matchAll(/[^ \t\r\n\f]+/g),
    ).flatMap((match) => {
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        return Array.from(range.getClientRects());
    });
}

function layoutsDiffer(
    collapsed: HTMLElement,
    preview: HTMLElement,
    expanded: HTMLElement,
) {
    if (
        preview.clientHeight > collapsed.clientHeight ||
        preview.clientHeight !== expanded.clientHeight
    )
        return true;

    // Compare unclamped text geometry. WebKit can report overflow and
    // different text rectangles for a clamp even when no line is hidden.
    const before = textRects(preview);
    const after = textRects(expanded);
    // WebKit rounds text ranges at preserved spaces to whole CSS pixels.
    const differs = (a: number, b: number) => Math.abs(a - b) > 1;
    return (
        before.length !== after.length ||
        before.some(
            (rect, index) =>
                differs(rect.x, after[index].x) ||
                differs(rect.y, after[index].y) ||
                differs(rect.width, after[index].width),
        )
    );
}

export default function RoomExplanation({
    explanation,
}: {
    explanation: string;
}) {
    const explanationId = useId();
    const [expanded, setExpanded] = useState(false);
    const [canExpand, setCanExpand] = useState(false);
    const collapsedRef = useRef<HTMLDivElement>(null);
    const previewRef = useRef<HTMLDivElement>(null);
    const expandedRef = useRef<HTMLDivElement>(null);
    const preview = explanation.replace(/(?:\r\n|\r|\n)+/g, " ");

    useLayoutEffect(() => {
        const collapsed = collapsedRef.current;
        const unclamped = previewRef.current;
        const full = expandedRef.current;
        if (!collapsed || !unclamped || !full) return;

        const update = () => {
            const different = layoutsDiffer(collapsed, unclamped, full);
            setCanExpand(different);
            if (!different) setExpanded(false);
        };
        const observer = new ResizeObserver(update);
        observer.observe(collapsed);
        observer.observe(unclamped);
        observer.observe(full);
        document.fonts.addEventListener("loadingdone", update);

        return () => {
            observer.disconnect();
            document.fonts.removeEventListener("loadingdone", update);
        };
    }, [explanation]);

    return (
        <>
            <div className="relative min-w-0 w-full">
                <div
                    id={explanationId}
                    className={`${textClass} ${expanded ? expandedClass : collapsedClass}`}
                    data-room-explanation
                    data-cursor="text"
                >
                    {expanded ? explanation : preview}
                </div>
                <div
                    aria-hidden="true"
                    className="invisible pointer-events-none absolute inset-0 overflow-hidden select-none"
                >
                    <div
                        ref={collapsedRef}
                        className={`absolute inset-x-0 top-0 ${textClass} ${collapsedClass}`}
                    >
                        {preview}
                    </div>
                    <div
                        ref={previewRef}
                        className={`absolute inset-x-0 top-0 ${textClass} whitespace-normal`}
                    >
                        {preview}
                    </div>
                    <div
                        ref={expandedRef}
                        className={`absolute inset-x-0 top-0 ${textClass} ${expandedClass}`}
                    >
                        {explanation}
                    </div>
                </div>
            </div>
            {canExpand && (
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
            )}
        </>
    );
}
