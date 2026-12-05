import { notFound } from "next/navigation";
import RoomBrowser from "@/components/layout/RoomBrowser";
import RoomList from "@/components/rooms/RoomList";
import { getPublicProfile } from "@/lib/profile/public-profiles";
import { getRoomsForProfile } from "@/lib/room/list-queries";
import { getUser } from "@/lib/auth/session";
import { getProfilePath } from "@/lib/room/urls";
import RoomPage from "@/components/rooms/detail/RoomPage";
import { generateMetadata as roomMetadata } from "@/lib/room/room-metadata";
import { readUserRoute, type UserRouteProps } from "@/lib/room/user-route";

export async function generateMetadata({ params }: UserRouteProps) {
    const route = readUserRoute(await params, "metadata");
    if (route.kind === "room") return roomMetadata(route);
    const profile = await getPublicProfile(route.username);
    if (!profile) return {};
    return {
        title: `${profile.display_name} - ETB`,
        alternates: { canonical: getProfilePath(profile.username) },
    };
}

export default async function ProfilePage({
    params,
    searchParams,
}: UserRouteProps) {
    const route = readUserRoute(await params, "page");
    if (route.kind === "room")
        return RoomPage({ ...route, query: await searchParams });
    const profile = await getPublicProfile(route.username);
    if (!profile) notFound();
    const viewerId = await getUser();
    const rooms = await getRoomsForProfile(profile.user_id, profile.username, viewerId);

    return (
        <RoomBrowser signedIn={Boolean(viewerId)}>
            <RoomList
                initialView="mine"
                publicRooms={[]}
                myRooms={[]}
                currentUser={null}
                initialSavedRoomIds={null}
                deferViewer
                profile={{
                    username: profile.username,
                    displayName: profile.display_name,
                    bio: profile.bio,
                    ownerId: viewerId === profile.user_id ? viewerId : undefined,
                    rooms,
                }}
            />
        </RoomBrowser>
    );
}
