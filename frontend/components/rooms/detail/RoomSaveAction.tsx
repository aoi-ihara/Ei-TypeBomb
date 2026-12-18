"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import { useEffect, useState } from "react";
import posthog from "posthog-js";
import type { RoomVisibility } from "@/type";
import Button from "@/components/ui/Button";
import { useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";

export default function RoomSaveAction({
    roomId,
    visibility,
}: {
    roomId: string;
    visibility: RoomVisibility;
}) {
    const { snapshot, ensureLoaded, retry, toggleSaved } = useRoomListViewer();
    const { currentUser, status, savedRoomIds } = snapshot;
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        ensureLoaded();
    }, [ensureLoaded]);

    const isSaved = savedRoomIds.includes(roomId);

    const handleSave = async () => {
        if (!currentUser || pending) return;
        setPending(true);
        setError("");
        try {
            const result = await toggleSaved(currentUser.id, roomId);
            if (!result) return;
            if (result.error) {
                setError(result.error);
                return;
            }
            posthog.capture("room_saved_toggled", {
                room_id: roomId,
                visibility,
                saved: result.saved,
            });
        } catch (error) {
            reportClientIncident("room.save_request", error);
            setError("セットの保存状態を更新できませんでした。");
        } finally {
            setPending(false);
        }
    };

    if (status === "error") {
        return (
            <Button onClick={retry} className="min-w-0 flex-1">
                保存状態を再読み込み
            </Button>
        );
    }
    if (status === "ready" && !currentUser) return null;

    return (
        <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Button
                onClick={handleSave}
                iconName={isSaved ? "bookmarkOff" : "bookmark"}
                className="w-full"
                loading={status !== "ready"}
            >
                {isSaved ? "保存を解除" : "保存"}
            </Button>
            {error && (
                <p className="text-red-500" role="alert">
                    {error}
                </p>
            )}
        </div>
    );
}
