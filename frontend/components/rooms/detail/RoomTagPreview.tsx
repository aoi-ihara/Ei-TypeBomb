"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import {
    ROOM_TAGS,
    roomTagScoresSchema,
    type RoomTagInput,
    type RoomTagScores,
} from "@/lib/room/room-tag-preview";

export default function RoomTagPreview({ input }: { input: RoomTagInput }) {
    const inFlight = useRef(false);
    const [pending, setPending] = useState(false);
    const [scores, setScores] = useState<RoomTagScores | null>(null);
    const [error, setError] = useState("");

    async function analyze() {
        if (inFlight.current) return;
        inFlight.current = true;
        setPending(true);
        setScores(null);
        setError("");

        try {
            const response = await fetch("/api/room-tag-preview", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(input),
                cache: "no-store",
            });
            const data = await response.json();
            if (!response.ok) {
                setError(typeof data.error === "string" ? data.error : "タグの解析に失敗しました。");
                return;
            }

            setScores(roomTagScoresSchema.parse(data.tags));
        } catch {
            setError("タグの解析に失敗しました。");
        } finally {
            inFlight.current = false;
            setPending(false);
        }
    }

    return (
        <div className="flex w-full flex-col gap-2">
            <Button
                onClick={analyze}
                className="w-full"
                disabled={pending}
                loading={pending}
                loadingText="タグを解析中…"
            >
                タグを解析
            </Button>
            <p className="text-sm opacity-50" data-cursor="text">
                タイトル・説明文・単語データをJevに送信します。
            </p>
            {scores && (
                <p className="text-sm font-mono" role="status" data-cursor="text">
                    {ROOM_TAGS.map((tag) => `${tag}: ${scores[tag]}/99`).join(" / ")}
                </p>
            )}
            {error && <p className="text-sm text-red-500" role="alert">{error}</p>}
        </div>
    );
}
