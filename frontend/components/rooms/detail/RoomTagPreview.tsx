"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import {
    roomTagScoresSchema,
    type RoomTagScores,
} from "@/lib/room/room-tag-preview";

export default function RoomTagPreview({ roomId }: { roomId: string }) {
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
                body: JSON.stringify({ roomId }),
                cache: "no-store",
            });
            const data = await response.json();
            if (!response.ok) {
                const message = typeof data?.error === "string" ? data.error : "タグの解析に失敗しました。";
                const code = typeof data?.code === "string" && /^[A-Z_]{1,64}$/.test(data.code)
                    ? data.code : null;
                const requestId = typeof data?.requestId === "string" &&
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.requestId)
                    ? data.requestId : null;
                setError([message, code, requestId && `診断ID: ${requestId}`].filter(Boolean).join("\n"));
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
                    {Object.entries(scores).map(([category, tags]) => (
                        <span key={category} className="block">
                            {category}: {Object.entries(tags).map(([tag, score]) => `${tag}: ${score}/99`).join(" / ")}
                        </span>
                    ))}
                </p>
            )}
            {error && <p className="whitespace-pre-wrap break-all text-sm text-red-500" role="alert">{error}</p>}
        </div>
    );
}
