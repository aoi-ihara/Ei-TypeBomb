"use client";

import { useEffect, useState } from "react";
import posthog from "posthog-js";
import type { Room } from "@/type";
import RoomCard from "@/components/rooms/RoomCard";
import { useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";
import { useRoomMastery } from "@/components/rooms/useRoomMastery";
import { usePathname } from "next/navigation";

export default function RelatedRooms({ rooms }: { rooms: Room[] }) {
    const { snapshot } = useRoomListViewer();
    const pathname = usePathname();
    return <RelatedRoomsContent key={JSON.stringify([pathname, snapshot.currentUser?.id])} rooms={rooms} />;
}

function RelatedRoomsContent({ rooms }: { rooms: Room[] }) {
    const { snapshot, ensureLoaded, toggleSaved } = useRoomListViewer();
    const { currentUser, ownedRoomIds, savedRoomIds } = snapshot;
    const mastery = useRoomMastery(currentUser?.id ?? null, rooms.map(room => room.id));

    const [saveError, setSaveError] = useState("");

    useEffect(() => {
        ensureLoaded();
    }, [ensureLoaded]);

    const handleSave = async (roomId: string) => {
        if (!currentUser) return;
        setSaveError("");
        try {
            const result = await toggleSaved(currentUser.id, roomId);
            if (!result) return;
            if (result.error) {
                setSaveError(result.error);
                return;
            }
            posthog.capture("room_saved_toggled", {
                room_id: roomId,
                saved: result.saved,
            });
        } catch (error) {
            console.error("Failed to update saved room", error);
            setSaveError("セットの保存状態を更新できませんでした。");
        }
    };

    if (!rooms.length) return null;
    return (
        <section
            className="flex w-full min-w-0 flex-col gap-4"
            aria-label="関連するセット"
        >
            <h2
                id="room-editor-settings"
                data-cursor="text"
                className="font-bold flex w-fit text-lg mt-4"
            >
                関連するセット
            </h2>
            {saveError && <p role="alert" className="text-red-500">{saveError}</p>}
            {rooms.map((room) => (
                <RoomCard
                    key={room.id}
                    room={room}
                    mastery={mastery[room.id]}
                    isSaved={savedRoomIds.includes(room.id)}
                    isOwner={ownedRoomIds.includes(room.id)}
                    onToggleSaved={
                        currentUser ? () => void handleSave(room.id) : undefined
                    }
                />
            ))}
        </section>
    );
}
