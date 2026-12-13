"use client";

import { useMemo } from "react";
import { kanaSurfaceSegments } from "@/lib/kana-surface";
import {
    isHiragana,
    isJapaneseTypingCharacter,
    kanaCompositionLayout,
    displayTypingCharacter,
} from "@/lib/romaji-input.mjs";

type Props = {
    answer: string;
    surface: string;
    confirmed: string;
    cells?: string[];
    composing: string;
    activeIndex: number;
    hintLength?: number;
    readonly?: boolean;
    onSelect?: (index: number) => void;
};

/**
 * Reuses the English h-16 / w-8 / font-mono key styling, while idle kana are
 * w-10 in the app font. The stable outer wrapper animates width changes.
 */
export default function KanaTypingBoxes({
    answer,
    surface,
    confirmed,
    cells,
    composing,
    activeIndex,
    hintLength = 0,
    readonly = false,
    onSelect,
}: Readonly<Props>) {
    const filled = Array.from(confirmed);
    const compositionStart = cells ? activeIndex : filled.length;
    const layout = kanaCompositionLayout(
        answer,
        compositionStart,
        composing,
        hintLength,
    );

    const segments = useMemo(
        () => kanaSurfaceSegments(surface, answer),
        [surface, answer],
    );
    const values = cells ?? filled;
    const converted = new Map<number, string>();
    for (const { start, end, text } of segments) {
        if (text === answer.slice(start, end)) continue;
        if (!readonly && activeIndex >= start && activeIndex < end) continue;
        if (composing && compositionStart >= start && compositionStart < end)
            continue;
        if (values.slice(start, end).join("") !== answer.slice(start, end))
            continue;
        const glyphs = Array.from(text);
        for (let index = start; index < end; index++) {
            // Keep each reading cell mounted as its width changes, including
            // when a short reading expands into several written characters.
            converted.set(
                index,
                index === end - 1
                    ? glyphs.slice(index - start).join("")
                    : (glyphs[index - start] ?? ""),
            );
        }
    }

    return (
        <>
            {Array.from(answer).map((char, index) => {
                const isActive = !readonly && index === activeIndex;
                const composingHere =
                    isHiragana(char) &&
                    index === compositionStart &&
                    composing.length > 0;
                // Once "ty"/"ch" identifies ちゃ, the small ゃ is already
                // represented by the same roman-key group and must disappear.
                const occupiedByPrevious =
                    composing.length > 0 &&
                    index > compositionStart &&
                    index < compositionStart + layout.occupies;
                const surfaceText = converted.get(index);
                const hidden = occupiedByPrevious || surfaceText === "";
                const width = hidden
                    ? 0
                    : surfaceText !== undefined
                      ? Array.from(surfaceText).length * 40
                      : composingHere
                        ? layout.slots * 32
                        : char === " "
                          ? 16
                          : isJapaneseTypingCharacter(char)
                            ? 40
                            : 32;

                return (
                    <div
                        key={index}
                        aria-hidden={hidden}
                        className={`relative z-20 h-16 shrink-0 overflow-hidden transition-[width] duration-200 ease-etb motion-reduce:transition-none ${hidden ? "pointer-events-none" : ""}`}
                        style={{ width }}
                    >
                        {composingHere ? (
                            <div className="flex h-16 w-max">
                                {Array.from(
                                    { length: layout.slots },
                                    (_, slot) => (
                                        <button
                                            key={slot}
                                            type="button"
                                            data-cursor="button"
                                            data-cursor-shape={
                                                readonly ? "2" : "1"
                                            }
                                            onClick={() => onSelect?.(index)}
                                            tabIndex={-1}
                                            aria-disabled={
                                                readonly || undefined
                                            }
                                            className={`relative h-16 w-8 shrink-0 cursor-text rounded-sm p-1 font-serif text-3xl font-bold transition-colors duration-150 ease-etb ${isActive && slot === composing.length ? "bg-(--color-border)" : ""}`}
                                            aria-label={[
                                                `${index + 1}文字目のローマ字、${slot + 1}キー目`,
                                                composing[slot] || "未入力",
                                                !composing[slot] &&
                                                    layout.hintRoman[slot] &&
                                                    `ヒント ${layout.hintRoman[slot]}`,
                                            ]
                                                .filter(Boolean)
                                                .join("、")}
                                        >
                                            {layout.hintRoman[slot] &&
                                                !composing[slot] && (
                                                    <div className="pointer-events-none absolute inset-1 flex items-center justify-center border-b border-(--color-border) opacity-25">
                                                        {layout.hintRoman[slot]}
                                                    </div>
                                                )}
                                            <div className="relative flex h-full w-full items-center justify-center border-b border-(--color-border)">
                                                {composing[slot] ?? ""}
                                            </div>
                                        </button>
                                    ),
                                )}
                            </div>
                        ) : (
                            <button
                                type="button"
                                tabIndex={-1}
                                data-cursor="button"
                                data-cursor-shape={readonly ? "2" : "1"}
                                onClick={() => onSelect?.(index)}
                                className={`relative h-16 cursor-text rounded-sm p-1 font-bold transition-colors duration-150 ease-etb ${char === " " ? "w-4 text-2xl" : isJapaneseTypingCharacter(char) ? "w-10 text-3xl" : "w-8 font-serif text-3xl"} ${isActive ? "bg-(--color-border)" : ""}`}
                                style={surfaceText ? { width } : undefined}
                                aria-disabled={readonly || undefined}
                                aria-label={[
                                    `${index + 1}文字目`,
                                    char === " "
                                        ? "空白"
                                        : surfaceText ||
                                          values[index] ||
                                          "未入力",
                                    surfaceText === undefined &&
                                        char !== " " &&
                                        index < hintLength &&
                                        `ヒント ${char}`,
                                ]
                                    .filter(Boolean)
                                    .join("、")}
                            >
                                {surfaceText === undefined &&
                                    index < hintLength && (
                                        <div className="pointer-events-none absolute inset-1 flex items-center justify-center border-b border-(--color-border) opacity-25">
                                            {displayTypingCharacter(char)}
                                        </div>
                                    )}
                                <div className="relative flex h-full w-full items-center justify-center border-b border-(--color-border)">
                                    {surfaceText ??
                                        displayTypingCharacter(
                                            values[index] ?? "",
                                        )}
                                </div>
                            </button>
                        )}
                    </div>
                );
            })}
        </>
    );
}
