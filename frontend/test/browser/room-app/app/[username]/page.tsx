import { notFound } from "next/navigation";
import { readUserRoute } from "@/lib/room/user-route";
import Detail from "../../RoomDetail";
import RoomBrowser from "@/components/layout/RoomBrowser";
import RoomList from "@/components/rooms/RoomList";
import { rooms, viewer } from "../../room-list";

export default async function Page({
    params,
}: {
    params: Promise<{ username: string }>;
}) {
    const route = readUserRoute(await params, "page");
    if (route.kind === "room")
        return Detail({ params: Promise.resolve({ link: route.link }) });
    if (route.username !== "fixture_owner.test") notFound();
    return (
        <RoomBrowser>
            <RoomList
                initialView="mine"
                publicRooms={[]}
                myRooms={[]}
                currentUser={viewer}
                initialSavedRoomIds={[]}
                profile={{
                    username: route.username,
                    displayName: "Fixture Owner",
                    bio: "Fixture profile",
                    ownerId: viewer.id,
                    rooms: rooms.filter(
                        (room) => room.ownerUsername === route.username,
                    ),
                }}
            />
        </RoomBrowser>
    );
}
