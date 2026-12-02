import { notFound } from "next/navigation";
import { isUsername, type RoomQuery } from "@/lib/room/urls";

export type RoomParams = { link: string; username?: string };
export type RoomPageProps = {
    params: Promise<RoomParams>;
    searchParams: Promise<RoomQuery>;
};
export type RoomRequest = { link: string; username?: string; query: RoomQuery };

export function readRoomParams({ link, username }: RoomParams) {
    if (username === undefined ? link.startsWith("@") : !isUsername(username)) notFound();
    return { link, username };
}

export async function readRoomRequest({ params, searchParams }: RoomPageProps): Promise<RoomRequest> {
    const [route, query] = await Promise.all([params, searchParams]);
    return { ...readRoomParams(route), query };
}
