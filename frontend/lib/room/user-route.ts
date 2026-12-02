import { notFound } from "next/navigation";
import { getProfileUsername, type RoomQuery } from "@/lib/room/urls";
import type { RoomParams } from "@/lib/room/room-request";

// The first dynamic segment includes the literal @ for public profiles.
// Old unprefixed links remain valid, even for rooms without an owner profile.
export type UserRouteProps = { params: Promise<{ username: string }>; searchParams: Promise<RoomQuery> };
export type UserRoomRouteProps = { params: Promise<{ username: string; link: string }>; searchParams: Promise<RoomQuery> };

export function legacyRoomParams(link: string): RoomParams {
    if (!link || link.startsWith("@")) notFound();
    return { link };
}

export async function profileRoomParams(params: UserRoomRouteProps["params"]): Promise<RoomParams> {
    const { username: handle, link } = await params;
    const username = getProfileUsername(handle);
    if (!username) notFound();
    return { username, link };
}
