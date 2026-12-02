import Page, { generateMetadata as metadata } from "@/components/rooms/editor/RoomEditorPage";
import { profileRoomParams, type UserRoomRouteProps } from "@/lib/room/user-route";

export async function generateMetadata(props: UserRoomRouteProps) {
    return metadata({ params: profileRoomParams(props.params) });
}

export default function Route(props: UserRoomRouteProps) {
    return Page({ ...props, params: profileRoomParams(props.params) });
}
