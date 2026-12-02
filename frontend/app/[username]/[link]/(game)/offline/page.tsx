import Page from "@/components/game/offline/RoomPlayPage";
import { generateMetadata as metadata } from "@/lib/room/room-metadata";
import { profileRoomParams, type UserRoomRouteProps } from "@/lib/room/user-route";

export async function generateMetadata(props: UserRoomRouteProps) {
    return metadata({ params: profileRoomParams(props.params) });
}

export default function Route(props: UserRoomRouteProps) {
    return Page({ ...props, params: profileRoomParams(props.params) });
}
