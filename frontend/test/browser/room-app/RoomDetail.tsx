import RoomBrowser from "@/components/layout/RoomBrowser";
import RoomDetailShell from "@/components/rooms/detail/RoomDetailShell";
import { fixtureRoomAddress } from "./room-address";
import Button from "@/components/ui/Button";
import { getRoomPath } from "@/lib/room/urls";
import RoomShareActions from "@/components/rooms/detail/RoomShareActions";
import RoomSaveAction from "@/components/rooms/detail/RoomSaveAction";
import RelatedRooms from "@/components/rooms/detail/RelatedRooms";
import { rooms } from "./room-list";

export default async function Detail({ params }: { params: Promise<{ link: string }> }) {
    const { link } = await params;
    const room = fixtureRoomAddress(link);
    const length = link === "room-0" ? 2 : 180;
    return (
        <RoomBrowser>
            <RoomDetailShell title={link} roomId={link}>
                {link === "room-0" && <RoomShareActions roomPath={getRoomPath(room)} roomId={link} visibility="public" />}
                {link === "room-0" && <RoomSaveAction roomId={link} visibility="public" />}
                <div className="col-span-full flex flex-col gap-2" data-detail-words>
                    {Array.from({ length }, (_, i) => (
                        <div key={i} className="flex h-8 items-center bg-(--color-background-secondary)">
                            Word {i}
                        </div>
                    ))}
                </div>
                <Button href={getRoomPath(room, "edit")} prefetch={false} navigation="push" navigationScope="root">
                    Edit detail
                </Button>
                {["room-70", "room-71", "room-72"].includes(link) && (
                    <RelatedRooms rooms={rooms.filter(room => ["room-70", "room-71", "room-72"].includes(room.id) && room.id !== link)} />
                )}
            </RoomDetailShell>
        </RoomBrowser>
    );
}
