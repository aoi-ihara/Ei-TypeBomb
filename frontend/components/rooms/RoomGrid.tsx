"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";
import type { Room } from "@/type";
import RoomCard from "@/components/rooms/RoomCard";
import Button from "@/components/ui/Button";
import { roomListRenderCount } from "@/lib/room/list-return";
import { useRoomListViewer } from "./RoomListViewerProvider";
import { useRoomMastery } from "./useRoomMastery";

const PAGE_SIZE = 24;

type RoomGridProps = {
    rooms: Room[];
    savedIds: string[];
    editableRoomIds: ReadonlySet<string>;
    onToggleSaved?: (roomId: string) => void;
    restoreRoomId?: string;
    onRoomNavigate?: (room: Room) => void;
};

export default function RoomGrid(props: RoomGridProps) {
    const pathname = usePathname();
    const { snapshot } = useRoomListViewer();
    const userId = snapshot.currentUser?.id ?? null;
    return <RoomGridContent key={JSON.stringify([pathname, userId])} {...props} userId={userId} />;
}

function RoomGridContent({
    rooms,
    savedIds,
    editableRoomIds,
    onToggleSaved,
    restoreRoomId: suppliedRestoreRoomId,
    onRoomNavigate,
    userId,
}: RoomGridProps & { userId: string | null }) {
    const pathname = usePathname();
    const navigation = useRoomNavigation();
    // Plain grids (such as public profiles) use the same history as the feed.
    // Filtered feeds can supply their own selection and restoration state.
    const restoreRoomId =
        suppliedRestoreRoomId ??
        (onRoomNavigate
            ? undefined
            : pathname
              ? navigation?.listReturn(pathname)?.roomId
              : undefined);
    const rememberRoom = (room: Room) => {
        if (onRoomNavigate) onRoomNavigate(room);
        else
            navigation?.rememberSelection({
                roomId: room.id,
                keyword: "",
                scrollTop: window.scrollY,
            });
    };
    const [loadedCount, setRenderCount] = useState(() =>
        roomListRenderCount(
            rooms.map((room) => room.id),
            restoreRoomId,
            PAGE_SIZE,
        ),
    );
    const renderCount = Math.max(
        loadedCount,
        restoreRoomId
            ? roomListRenderCount(
                  rooms.map((room) => room.id),
                  restoreRoomId,
                  PAGE_SIZE,
              )
            : PAGE_SIZE,
    );
    const sentinelRef = useRef<HTMLDivElement>(null);
    const hasMore = renderCount < rooms.length;
    const visibleRooms = rooms.slice(0, renderCount);
    const mastery = useRoomMastery(userId, visibleRooms.map(room => room.id));

    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (
            !sentinel ||
            !hasMore ||
            typeof IntersectionObserver === "undefined"
        )
            return;

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setRenderCount((count) =>
                        Math.min(
                            Math.max(count, renderCount) + PAGE_SIZE,
                            rooms.length,
                        ),
                    );
                }
            },
            { rootMargin: "400px" },
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [hasMore, rooms.length, renderCount]);

    return (
        <div className="w-full">
            <div className="grid grid-cols-1 md:grid-cols-2 w-full gap-4">
                {visibleRooms.map((room, index) => (
                    <RoomCard
                        key={room.id}
                        room={room}
                        mastery={mastery[room.id]}
                        isSaved={savedIds.includes(room.id)}
                        isOwner={editableRoomIds.has(room.id)}
                        eagerPrefetch={index < 2}
                        onRoomNavigate={() => rememberRoom(room)}
                        onToggleSaved={
                            onToggleSaved
                                ? () => onToggleSaved(room.id)
                                : undefined
                        }
                    />
                ))}
            </div>
            {hasMore && (
                <div ref={sentinelRef} className="flex justify-center py-6">
                    <Button
                        variant="text"
                        onClick={() =>
                            setRenderCount((count) =>
                                Math.min(
                                    Math.max(count, renderCount) + PAGE_SIZE,
                                    rooms.length,
                                ),
                            )
                        }
                    >
                        さらに表示
                    </Button>
                </div>
            )}
        </div>
    );
}
