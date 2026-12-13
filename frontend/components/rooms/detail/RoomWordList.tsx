"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";

const PAGE_SIZE = 50;

export type RoomWord = [id: string, prompt: string, answer: string];

export default function RoomWordList({ words }: { words: RoomWord[] }) {
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

    return (
        <section className="order-3 flex w-full flex-col gap-4 rounded-lg bg-(--color-background-secondary) px-4 py-4">
            {words.length ? (
                words
                    .slice(0, visibleCount)
                    .map(([id, prompt, answer], index) => (
                        <div
                            key={id}
                            className={`grid font-serif grid-cols-2 ${index > 0 ? "border-t border-(--color-border) pt-4" : ""}`}
                        >
                            <span
                                className="w-full line-clamp-1"
                                data-cursor="text"
                            >
                                {prompt}
                            </span>
                            <span
                                className="w-full line-clamp-1"
                                data-cursor="text"
                            >
                                {answer}
                            </span>
                        </div>
                    ))
            ) : (
                <p className="opacity-50 italic" data-cursor="text">
                    問題なし
                </p>
            )}
            {visibleCount < words.length && (
                <Button
                    iconName="chevronDown"
                    onClick={() =>
                        setVisibleCount((count) => count + PAGE_SIZE)
                    }
                >
                    問題をさらに表示
                </Button>
            )}
        </section>
    );
}
