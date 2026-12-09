"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import type { Room } from "@/type";
import RoomCard from "@/components/rooms/RoomCard";
import { useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";

export default function RelatedRooms({ rooms }: { rooms: Room[] }) {
    const { snapshot, ensureLoaded, toggleSaved } = useRoomListViewer();
    const { currentUser, ownedRoomIds, savedRoomIds } = snapshot;

    useEffect(() => {
        ensureLoaded();
    }, [ensureLoaded]);

    const handleSave = async (roomId: string) => {
        if (!currentUser) return;
        try {
            const result = await toggleSaved(currentUser.id, roomId);
            if (!result) return;
            if (result.error) {
                console.error(result.error);
                return;
            }
            posthog.capture("room_saved_toggled", {
                room_id: roomId,
                saved: result.saved,
            });
        } catch (error) {
            console.error("Failed to update saved room", error);
        }
    };

    if (!rooms.length) return null;
    return (
        <section
            className="flex w-full min-w-0 flex-col gap-4"
            aria-label="関連するルーム"
        >
            <h2
                id="room-editor-settings"
                data-cursor="text"
                className="font-bold flex w-fit text-lg mt-4"
            >
                関連するルーム
            </h2>
            {rooms.map((room) => (
                <RoomCard
                    key={room.id}
                    room={room}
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
