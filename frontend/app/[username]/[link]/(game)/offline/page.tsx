import Page from "@/components/game/offline/RoomPlayPage";
import { generateMetadata as metadata } from "@/lib/room/room-metadata";
import {
    readUserRoomRoute,
    type UserRoomRouteProps,
} from "@/lib/room/user-route";

export async function generateMetadata({ params }: UserRoomRouteProps) {
    return metadata(readUserRoomRoute(await params, "metadata", "offline"));
}

export default async function Route({
    params,
    searchParams,
}: UserRoomRouteProps) {
    const route = readUserRoomRoute(await params, "page", "offline");
    return Page({ ...route, query: await searchParams });
}
