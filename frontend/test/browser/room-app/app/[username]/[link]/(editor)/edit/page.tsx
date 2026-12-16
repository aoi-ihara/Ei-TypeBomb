import {
    readUserRoomRoute,
    type UserRoomRouteProps,
} from "@/lib/room/user-route";
import Edit from "../../../../../RoomEditor";

export default async function Page({ params }: UserRoomRouteProps) {
    const { link } = readUserRoomRoute(await params, "page", "edit");
    return Edit({ params: Promise.resolve({ link }) });
}
