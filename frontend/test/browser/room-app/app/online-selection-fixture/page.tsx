"use client";

import { useState } from "react";
import GameView from "@/components/game/GameView";
import type { Item, Room } from "@/type";

const items: Item[] = ["apple", "banana", "orange", "grape"].map(
    (answer, index) => ({
        id: answer,
        type: "typed_recall" as const,
        prompt: index === 0 ? "question ".repeat(30).trim() : "question",
        answer: answer.repeat(12),
    }),
);
const shortItems: Item[] = items.map((item) => ({
    ...item,
    id: `${item.id}-short`,
    prompt: "question",
    answer: item.id,
}));
const room: Room = {
    id: "online-selection",
    title: "Selection test",
    items,
    maxPlayers: 4,
};
const users = [
    { id: "one", displayName: "One" },
    { id: "two", displayName: "Two" },
];

export default function OnlineSelectionFixture() {
    const [userId, setUserId] = useState("one");
    const [soloMode, setSoloMode] = useState(false);
    const [shortQuestion, setShortQuestion] = useState(false);
    const activeItems = shortQuestion ? shortItems : items;
    return (
        <div
            className="flex h-full min-h-0 w-full flex-col"
            data-page-without-header
        >
            <div className="flex shrink-0 gap-2">
                <button
                    onClick={() => {
                        setUserId("one");
                        setSoloMode(false);
                    }}
                >
                    Own turn
                </button>
                <button
                    onClick={() => {
                        setUserId("two");
                        setSoloMode(false);
                    }}
                >
                    Other turn
                </button>
                <button
                    onClick={() => {
                        setUserId("spectator");
                        setSoloMode(false);
                    }}
                >
                    Spectator
                </button>
                <button onClick={() => setShortQuestion(true)}>
                    Short question
                </button>
                <button
                    onClick={() => {
                        setUserId("one");
                        setSoloMode(true);
                    }}
                >
                    Offline
                </button>
            </div>
            <div className="min-h-0 flex-1">
                <GameView
                    room={{ ...room, items: activeItems }}
                    users={users}
                    positions={[]}
                    userId={userId}
                    currentTurn={0}
                    bombStatus={0}
                    currentItem={activeItems[0]}
                    currentInput=""
                    isStarted
                    isSpectator={userId === "spectator"}
                    result={null}
                    answerMode="selection"
                    choiceOptions={activeItems.map((item) => item.answer)}
                    soloMode={soloMode}
                    reserveTopSpace={false}
                    onSuccess={() => {}}
                    onChangeInput={() => {}}
                    onPlayAgain={() => {}}
                    onCreateRoom={() => {}}
                />
            </div>
        </div>
    );
}
