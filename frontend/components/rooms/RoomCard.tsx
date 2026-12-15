"use client";

import { getRoomPath } from "@/lib/room/urls";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { Room } from "@/type";
import { Icon } from "@/components/ui/Icon";
import Button from "@/components/ui/Button";
import posthog from "posthog-js";
import Link from "next/link";
import { useNavigation } from "@/components/layout/Navigation";
import RoomMasteryBar from "./RoomMasteryBar";
import type { RoomMastery } from "@/lib/playground/room-mastery";

export default function RoomCard({
    room,
    isSaved = false,
    isOwner,
    onToggleSaved,
    onRoomNavigate,
    mastery,
    className,
}: {
    room: Room;
    isSaved?: boolean;
    isOwner: boolean;
    onToggleSaved?: () => void;
    onRoomNavigate?: () => void;
    mastery?: RoomMastery;
    className?: string;
}) {
    const router = useRouter();
    const navigate = useNavigation();
    const lastPrefetchRef = useRef<{ link: string; at: number } | null>(null);
    const surfaceRef = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const [copied, setCopied] = useState(false);
    const roomPath = getRoomPath(room);
    const editPath = getRoomPath(room, "edit");

    const prefetchOnIntent = (target: EventTarget) => {
        if (
            room.visibility !== "public" ||
            !(target instanceof Element) ||
            target.closest("a")?.getAttribute("href") !== roomPath
        )
            return;
        // ETB currently keeps dynamic Router Cache entries for 30 seconds.
        // Limit duplicate prefetches but allow a new one after expiry.
        const last = lastPrefetchRef.current;
        if (last?.link === roomPath && Date.now() - last.at < 25_000) return;

        lastPrefetchRef.current = { link: roomPath, at: Date.now() };
        router.prefetch(roomPath, { kind: "full" });
    };

    const copyRoomLink = async () => {
        try {
            const path = roomPath;
            await navigator.clipboard.writeText(window.location.origin + path);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
            posthog.capture("room_code_copied", { room_id: room.id });
        } catch (error) {
            console.error("Failed to copy room URL:", error);
        }
    };

    return (
        <article
            data-room-list-card={room.id}
            className={`room-card relative h-full w-full rounded-lg ${className}`}
            onPointerOver={(event) => {
                if (event.pointerType !== "touch")
                    prefetchOnIntent(event.target);
            }}
            onFocus={(event) => {
                if (event.target.matches(":focus-visible")) {
                    prefetchOnIntent(event.target);
                }
            }}
            onClickCapture={(event) => {
                if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    !(event.target instanceof Element)
                )
                    return;
                const href = event.target.closest("a")?.getAttribute("href");
                if (href === roomPath || href === editPath) onRoomNavigate?.();
            }}
        >
            <Link
                className="room-card-link absolute inset-0 rounded-lg cursor-pointer"
                aria-labelledby={titleId}
                onClick={() => {
                    posthog.capture("play_clicked", { room_id: room.id });
                }}
                onNavigate={(event) => {
                    startNavigationProgress();
                    const source = surfaceRef.current;
                    navigate?.(
                        roomPath,
                        "push",
                        event.preventDefault,
                        source ? { transition: "morph", source } : undefined,
                    );
                }}
                prefetch={false}
                href={roomPath}
            />
            <div
                ref={surfaceRef}
                data-navigation-morph-target={room.id}
                className="room-card-surface pointer-events-none relative z-10 flex h-full flex-col rounded-lg bg-(--color-background-secondary) shadow-[8px_8px_0px_0px_var(--color-border)] transition-transform duration-(--duration-etb) ease-etb"
            >
                {mastery && (
                    <div className="absolute inset-0 rounded-lg overflow-hidden pointer-events-none">
                        <RoomMasteryBar className="h-1" mastery={mastery} />
                    </div>
                )}
                <div className="flex h-full flex-col items-start gap-4">
                    <div className="flex min-w-0 px-4 pt-4 items-center gap-2">
                        <Icon
                            name={
                                room.visibility === "public"
                                    ? "earth"
                                    : room.visibility === "unlisted"
                                      ? "link"
                                      : "lock"
                            }
                        />
                        <h2
                            id={titleId}
                            className={`min-w-0 flex-1 w-full line-clamp-1 font-bold font-mono  ${!room.title && "italic opacity-50"}`}
                            data-cursor="text"
                        >
                            {room.title || "タイトルなし"}
                        </h2>
                    </div>

                    <p
                        className={`line-clamp-2 w-full px-4 text-start whitespace-pre-wrap ${!room.explanation && "italic opacity-50"}`}
                        data-cursor="text"
                    >
                        {room.explanation || "説明なし"}
                    </p>

                    <div className="flex flex-wrap gap-4 px-4 pb-4">
                        <div className="flex items-end gap-2 opacity-50">
                            <Icon name="usersRound" />
                            <span
                                className="flex gap-1 items-center"
                                data-cursor="text"
                            >
                                <span className="text-sm">最大</span>
                                <span className="font-bold font-mono">
                                    {room.maxPlayers ?? 2}
                                </span>
                                <span className="text-sm">人</span>
                            </span>
                        </div>
                        <div className="flex items-end gap-2 opacity-50">
                            <Icon name="playingCardsFan" />
                            <span
                                className="flex gap-1 items-center"
                                data-cursor="text"
                            >
                                <span className="font-bold font-mono">
                                    {room.itemCount ?? room.items?.length ?? 0}
                                </span>
                                <span className="text-sm">個の問題</span>
                            </span>
                        </div>
                    </div>
                </div>

                <div className="mt-auto button-group items-center justify-end *:pointer-events-auto">
                    <Button
                        href={roomPath}
                        navigation="push"
                        navigationTransition="morph"
                        navigationMorphSource={surfaceRef}
                        prefetch={false}
                        aria-label="セットを開く"
                        iconName="play"
                        variant="text"
                        padding="middle"
                    />
                    {isOwner && (
                        <Button
                            href={editPath}
                            navigation="push"
                            navigationScope="root"
                            prefetch={false}
                            aria-label="セットを編集"
                            iconName="pen"
                            variant="text"
                            padding="middle"
                        />
                    )}
                    <Button
                        onClick={copyRoomLink}
                        aria-label="セットのリンクをコピー"
                        iconName={copied ? "check" : "link"}
                        variant="text"
                        padding="middle"
                    />
                    {onToggleSaved && (
                        <Button
                            onClick={onToggleSaved}
                            aria-label={isSaved ? "保存を解除" : "保存"}
                            iconName={isSaved ? "bookmarkOff" : "bookmark"}
                            variant="text"
                            padding="middle"
                        />
                    )}
                </div>
            </div>
        </article>
    );
}
