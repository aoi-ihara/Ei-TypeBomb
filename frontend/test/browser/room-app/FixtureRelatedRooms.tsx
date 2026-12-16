"use client";

import { use } from "react";
import RelatedRooms from "@/components/rooms/detail/RelatedRooms";
import type { Room } from "@/type";

export default function FixtureRelatedRooms({
    roomId,
    rooms,
}: {
    roomId: string;
    rooms: Room[];
}) {
    const gate =
        typeof window === "undefined"
            ? undefined
            : window.fixtureRelatedRoomsGate;
    if (gate?.roomId === roomId) use(gate.ready);
    return <RelatedRooms rooms={rooms} />;
}

declare global {
    interface Window {
        fixtureRelatedRoomsGate?: {
            roomId: string;
            ready: Promise<void>;
            release: () => void;
        };
    }
}
