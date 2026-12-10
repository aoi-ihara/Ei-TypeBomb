"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import MorphDialog from "@/components/ui/MorphDialog";
import {
    type AnswerModeOption,
    normalizeAnswerMode,
    type OfflineAnswerMode,
} from "@/lib/answer-mode";
import { PopUp } from "@/components/ui/PopUp";
import dynamic from "next/dynamic";

// Turnstile is only needed when joining a password-protected room.
const TurnstileChallenge = dynamic(() =>
    import("@/components/ui/TurnstileChallenge").then(
        (mod) => mod.TurnstileChallenge,
    ),
);
import { getRoomStatusFromId } from "@/lib/room/get";
import { signInToRoom } from "@/lib/room/auth";
import posthog from "posthog-js";
import type { RoomVisibility } from "@/type";
import { getRoomPath, withRoomQuery, type RoomAddress } from "@/lib/room/urls";

type PlayMode = "online" | "offline";
const validDisplayName = (name: string) =>
    name.trim().length > 0 &&
    name.trim().length <= 50 &&
    !/[\p{Cc}\p{Cf}]/u.test(name);

export default function PlayRoom({
    roomId,
    visibility,
    alreadyAuthorized,
    itemCount,
    availableAnswerModes,
    isOwner,
    isSignedIn,
    room,
}: {
    roomId: string;
    visibility: RoomVisibility;
    alreadyAuthorized: boolean;
    itemCount: number;
    availableAnswerModes: AnswerModeOption[];
    isOwner: boolean;
    isSignedIn: boolean;
    room: RoomAddress;
}) {
    const router = useRouter();
    const [roomLoading, setRoomLoading] = useState(!alreadyAuthorized);
    const [showPasswordField, setShowPasswordField] = useState(false);
    const [roomPassword, setRoomPassword] = useState("");
    const [displayName, setDisplayName] = useState("");
    const defaultAnswerMode = normalizeAnswerMode(
        undefined,
        availableAnswerModes,
    );
    const cardOnly = availableAnswerModes.length === 1;
    const needsPassword = showPasswordField && !alreadyAuthorized;
    const [activeDialog, setActiveDialog] = useState<PlayMode | null>(null);
    const [joining, setJoining] = useState<PlayMode | null>(null);
    const joinPending = useRef(false);
    const [pendingAnswerMode, setPendingAnswerMode] =
        useState<OfflineAnswerMode>(defaultAnswerMode);
    const [turnstile, setTurnstile] = useState(false);
    const [turnstileMode, setTurnstileMode] = useState<PlayMode | null>(null);
    const [turnstileAnswerMode, setTurnstileAnswerMode] =
        useState<OfflineAnswerMode>("selection");
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;

        if (alreadyAuthorized) {
            return () => {
                active = false;
            };
        }

        getRoomStatusFromId(roomId)
            .then((result) => {
                if (!active) return;
                setRoomLoading(false);
                if (result === null) {
                    setError("セット情報を取得できませんでした。");
                    return;
                }
                setShowPasswordField(result);
            })
            .catch((reason) => {
                if (!active) return;
                console.error("Failed to load room status:", reason);
                setRoomLoading(false);
                setError("セット情報を取得できませんでした。");
            });

        return () => {
            active = false;
        };
    }, [roomId, alreadyAuthorized]);

    const navigateToMode = (
        mode: PlayMode,
        selectedAnswerMode: OfflineAnswerMode,
    ) => {
        posthog.capture("room_entered", {
            room_id: roomId,
            visibility,
            mode,
        });
        startNavigationProgress();
        router.push(
            mode === "offline"
                ? withRoomQuery(getRoomPath(room, "offline"), {
                      answerMode: selectedAnswerMode,
                  })
                : getRoomPath(room, "online"),
        );
    };

    const handleSignIn = async (
        turnstileToken: string | undefined,
        mode: PlayMode,
        selectedAnswerMode: OfflineAnswerMode,
    ) => {
        if (itemCount === 0) {
            setError(
                "このセットには単語がありません。セットの所有者が単語を追加するまでプレイできません。",
            );
            return;
        }

        if (joinPending.current) return;
        joinPending.current = true;
        setPendingAnswerMode(selectedAnswerMode);
        setJoining(mode);
        setError("");

        try {
            const result = await signInToRoom(
                {
                    id: roomId,
                    password: showPasswordField ? roomPassword : "",
                },
                turnstileToken,
                mode,
            );

            if (result === null) {
                navigateToMode(mode, selectedAnswerMode);
                return;
            }

            posthog.capture("room_entry_failed", {
                room_id: roomId,
                visibility,
                mode,
            });
            setError(result);
            joinPending.current = false;
            setJoining(null);
        } catch (reason) {
            console.error("Failed to authorize room:", reason);
            setError("セットの認証に失敗しました。もう一度お試しください。");
            joinPending.current = false;
            setJoining(null);
        }
    };

    const handleContinue = (
        mode: PlayMode,
        selectedAnswerMode: OfflineAnswerMode = defaultAnswerMode,
    ) => {
        if (joinPending.current || turnstile) return;
        if (itemCount === 0) {
            setError(
                "このセットには単語がありません。セットの所有者が単語を追加するまでプレイできません。",
            );
            return;
        }

        setError("");
        if (mode === "online" && !isSignedIn) {
            if (!validDisplayName(displayName)) {
                setError("表示名を入力してください（50文字以内）。");
                return;
            }
            try {
                localStorage.setItem("display-name", displayName.trim());
            } catch {}
        }
        if (showPasswordField && !alreadyAuthorized) {
            setTurnstileMode(mode);
            setTurnstileAnswerMode(selectedAnswerMode);
            setTurnstile(true);
            return;
        }
        void handleSignIn(undefined, mode, selectedAnswerMode);
    };

    const renderModeDialog = (mode: PlayMode) => {
        const isOnline = mode === "online";
        const isActive = activeDialog === mode;
        const needsDisplayName = isOnline && !isSignedIn;
        const directPlay = !needsPassword && (isOnline ? isSignedIn : cardOnly);
        const title = needsDisplayName
            ? "表示名"
            : isOnline || cardOnly
              ? "パスワード"
              : "出題形式";
        const button = (
            <Button
                onClick={() => {
                    if (joinPending.current || turnstile) return;
                    if (directPlay) {
                        handleContinue(mode);
                        return;
                    }
                    setError("");
                    if (needsDisplayName) {
                        try {
                            setDisplayName(
                                (
                                    localStorage.getItem("display-name") ?? ""
                                ).slice(0, 50),
                            );
                        } catch {
                            // The dialog remains usable when browser storage is unavailable.
                        }
                    }
                    setActiveDialog(mode);
                }}
                className="w-full"
                variant="primary"
                iconName={isOnline ? "users" : "user"}
                disabled={roomLoading || itemCount === 0 || joining !== null || turnstile}
                loading={joining === mode && !isActive}
            >
                {isOnline ? "オンライン" : "オフライン"}
            </Button>
        );

        if (directPlay) return button;
        return (
            <MorphDialog
                key={mode}
                button={button}
                title={title}
                description={
                    showPasswordField && !alreadyAuthorized
                        ? needsDisplayName
                            ? "表示名とパスワードを入力してください。"
                            : isOnline || cardOnly
                              ? "パスワードを入力してください。"
                              : "出題形式とパスワードを入力してください。"
                        : isOnline
                          ? "表示名を入力してください。"
                          : "学習モードを選択してください。"
                }
                alignment="vertical"
                size={
                    (!showPasswordField || alreadyAuthorized) && !isOnline
                        ? "small"
                        : "middle"
                }
                open={isActive}
                onClose={() => setActiveDialog(null)}
            >
                {needsDisplayName && (
                    <Input
                        value={displayName}
                        onChange={(event) =>
                            setDisplayName(event.target.value.slice(0, 50))
                        }
                        label="表示名"
                        autoComplete="nickname"
                        disabled={joining !== null}
                    />
                )}
                {showPasswordField && !alreadyAuthorized && (
                    <Input
                        value={roomPassword}
                        type="password"
                        onChange={(event) =>
                            setRoomPassword(event.target.value)
                        }
                        label="セットのパスワード"
                        disabled={joining !== null}
                        autoComplete="current-password"
                    />
                )}

                {error && isActive && (
                    <p className="w-full text-sm text-red-500" role="alert">
                        {error}
                    </p>
                )}

                {!isOnline && !cardOnly ? (
                    <div className="flex w-full flex-col gap-4">
                        {availableAnswerModes.map(({ value }) => (
                            <Button
                                key={value}
                                onClick={() => handleContinue(mode, value)}
                                className="w-full"
                                variant="primary"
                                disabled={
                                    joining !== null ||
                                    turnstile ||
                                    (needsPassword && !roomPassword)
                                }
                                loading={
                                    joining === mode &&
                                    pendingAnswerMode === value
                                }
                                iconName={
                                    value === "input"
                                        ? "keyboard"
                                        : value === "selection"
                                          ? "menu"
                                          : "playingCardsFan"
                                }
                            >
                                {value === "input"
                                    ? "タイピング"
                                    : value === "selection"
                                      ? "選択問題"
                                      : "カード"}
                            </Button>
                        ))}
                    </div>
                ) : (
                    <Button
                        onClick={() => handleContinue(mode)}
                        className="w-full"
                        variant="primary"
                        disabled={
                            joining !== null ||
                            turnstile ||
                            (needsDisplayName &&
                                !validDisplayName(displayName)) ||
                            (showPasswordField &&
                                !alreadyAuthorized &&
                                !roomPassword)
                        }
                        loading={joining === mode}
                        iconName="chevronRight"
                    >
                        続ける
                    </Button>
                )}
            </MorphDialog>
        );
    };

    return (
        <div className="flex w-full flex-col gap-4">
            {!roomLoading && (
                <div className="grid w-full grid-cols-2 gap-4">
                    {renderModeDialog("online")}
                    {renderModeDialog("offline")}
                </div>
            )}

            {isOwner && (
                <Button
                    href={getRoomPath(room, "edit")}
                    prefetch={false}
                    navigation="push"
                    navigationScope="root"
                    className="w-full"
                    iconName="pen"
                >
                    編集
                </Button>
            )}

            {error && !activeDialog && !turnstile && (
                <p className="w-full text-sm text-red-500" role="alert">
                    {error}
                </p>
            )}

            <PopUp show={turnstile}>
                <TurnstileChallenge
                    onSuccess={(token) => {
                        setTurnstile(false);
                        const mode = turnstileMode;
                        setTurnstileMode(null);
                        if (mode)
                            void handleSignIn(token, mode, turnstileAnswerMode);
                    }}
                    onFail={(reason) => {
                        setTurnstile(false);
                        setTurnstileMode(null);
                        setError(reason);
                    }}
                    onCancel={() => {
                        setTurnstile(false);
                        setTurnstileMode(null);
                    }}
                />
            </PopUp>
        </div>
    );
}
