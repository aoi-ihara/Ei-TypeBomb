import Page, {
    generateMetadata as metadata,
} from "@/components/rooms/editor/RoomEditorPage";
import {
    readUserRoomRoute,
    type UserRoomRouteProps,
} from "@/lib/room/user-route";

export async function generateMetadata({ params }: UserRoomRouteProps) {
    return metadata(readUserRoomRoute(await params, "metadata", "edit"));
}

export default async function Route({
    params,
    searchParams,
}: UserRoomRouteProps) {
    const route = readUserRoomRoute(await params, "page", "edit");
    return Page({ ...route, query: await searchParams });
}
