import { notFound } from "next/navigation";
import RoomPage from "@/components/rooms/detail/RoomPage";
import RoomEditorPage, { generateMetadata as editorMetadata } from "@/components/rooms/editor/RoomEditorPage";
import OfflinePlayPage from "@/components/game/offline/RoomPlayPage";
import OnlinePlayPage from "@/components/game/online/RoomPlayPage";
import { generateMetadata as roomMetadata } from "@/lib/room/room-metadata";
import { legacyRoomParams, profileRoomParams, type UserRoomRouteProps } from "@/lib/room/user-route";

// A bare /room/edit (or /offline, /online) is a legacy subroute.
// /@user/edit is instead a room whose slug happens to be "edit".
async function resolveRoute(props: UserRoomRouteProps) {
    const { username, link } = await props.params;
    if (username.startsWith("@")) {
        return { mode: "detail", props: { ...props, params: profileRoomParams(props.params) } } as const;
    }
    if (link !== "edit" && link !== "offline" && link !== "online") notFound();
    return { mode: link, props: { ...props, params: Promise.resolve(legacyRoomParams(username)) } } as const;
}

export async function generateMetadata(props: UserRoomRouteProps) {
    const route = await resolveRoute(props);
    return route.mode === "edit" ? editorMetadata(route.props) : roomMetadata(route.props);
}

export default async function Page(props: UserRoomRouteProps) {
    const route = await resolveRoute(props);
    switch (route.mode) {
        case "edit": return RoomEditorPage(route.props);
        case "offline": return OfflinePlayPage(route.props);
        case "online": return OnlinePlayPage(route.props);
        default: return RoomPage(route.props);
    }
}
