"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";
import { useRoomMastery } from "@/components/rooms/useRoomMastery";
import RoomMasteryBar from "@/components/rooms/RoomMasteryBar";
import Shell from "@/components/layout/Shell";
import { useRoomListBackHref } from "@/components/layout/RoomBrowser";

export default function RoomDetailShell({
    title,
    roomId,
    children,
}: {
    title: string;
    roomId: string;
    children: ReactNode;
}) {
    const backHref = useRoomListBackHref();
    const pathname = usePathname();
    const { snapshot, authEpoch } = useRoomListViewer();
    const mastery = useRoomMastery(
        snapshot.currentUser?.id ?? null,
        pathname,
        [roomId],
        snapshot.status === "ready",
        authEpoch,
    )[roomId];

    return (
        <Shell
            title={title}
            className="grid lg:grid-cols-2 gap-4 px-4"
            back={backHref}
            size="xlarge"
            morphTarget={roomId}
        >
            <div className="order-first col-span-full h-2 w-full overflow-hidden rounded-full bg-(--color-background-secondary)">
                {mastery && (
                    <RoomMasteryBar className="h-2" mastery={mastery} />
                )}
            </div>
            {children}
        </Shell>
    );
}
