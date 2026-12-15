import type { Room } from "@/type";
import { fixtureRoomAddress } from "./room-address";

export const viewer = { id: "fixture", email: null, displayName: null };

export const rooms: Room[] = Array.from({ length: 85 }, (_, index) => ({
    ...fixtureRoomAddress("room-" + index),
    title: index % 2 ? "Match " + index : "Other " + index,
    visibility: "public",
    userId: viewer.id,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, -index)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, -index)).toISOString(),
}));
