import RoomPage from "@/components/rooms/detail/RoomPage";
import RoomEditorPage, {
    generateMetadata as editorMetadata,
} from "@/components/rooms/editor/RoomEditorPage";
import OfflinePlayPage from "@/components/game/offline/RoomPlayPage";
import OnlinePlayPage from "@/components/game/online/RoomPlayPage";
import { generateMetadata as roomMetadata } from "@/lib/room/room-metadata";
import {
    readUserRoomRoute,
    type UserRoomRouteProps,
} from "@/lib/room/user-route";

export async function generateMetadata({ params }: UserRoomRouteProps) {
    const route = readUserRoomRoute(await params, "metadata");
    return route.subroute === "edit"
        ? editorMetadata(route)
        : roomMetadata(route);
}

export default async function Page({
    params,
    searchParams,
}: UserRoomRouteProps) {
    const route = readUserRoomRoute(await params, "page");
    const request = { ...route, query: await searchParams };
    switch (route.subroute) {
        case "edit":
            return RoomEditorPage(request);
        case "offline":
            return OfflinePlayPage(request);
        case "online":
            return OnlinePlayPage(request);
        default:
            return RoomPage(request);
    }
}
