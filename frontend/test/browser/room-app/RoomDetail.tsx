import { Suspense } from "react";
import RoomBrowser from "@/components/layout/RoomBrowser";
import RoomDetailShell from "@/components/rooms/detail/RoomDetailShell";
import { fixtureRoomAddress } from "./room-address";
import Button from "@/components/ui/Button";
import { getRoomPath } from "@/lib/room/urls";
import { getEtbUrl } from "@/lib/config/base-url";
import RoomAuthorLink from "@/components/rooms/detail/RoomAuthorLink";
import RoomShareActions from "@/components/rooms/detail/RoomShareActions";
import RoomSaveAction from "@/components/rooms/detail/RoomSaveAction";
import PlayRoom from "@/components/rooms/detail/PlayRoom";
import { ANSWER_MODE_LABELS } from "@/lib/answer-mode";
import FixtureRelatedRooms from "./FixtureRelatedRooms";
import { rooms } from "./room-list";

export default async function Detail({
    params,
}: {
    params: Promise<{ link: string }>;
}) {
    const { link } = await params;
    const room = fixtureRoomAddress(link);
    const isPlayFixture = link === "menu-trigger-fixture";
    const related =
        link === "room-73"
            ? rooms.filter((room) => ["room-73", "room-74"].includes(room.id))
            : rooms.filter(
                  (room) =>
                      ["room-70", "room-71", "room-72"].includes(link) &&
                      ["room-70", "room-71", "room-72"].includes(room.id) &&
                      room.id !== link,
              );
    const length = link === "room-0" || isPlayFixture ? 2 : 180;
    return (
        <RoomBrowser>
            <RoomDetailShell title={link} roomId={link}>
                {room.ownerUsername && (
                    <RoomAuthorLink username={room.ownerUsername} />
                )}
                {link === "room-0" && (
                    <div className="flex w-full items-start gap-4">
                        <RoomSaveAction roomId={link} visibility="public" />
                        <RoomShareActions
                            roomUrl={getEtbUrl(getRoomPath(room))}
                            roomId={link}
                            visibility="public"
                        />
                    </div>
                )}
                {isPlayFixture && (
                    <PlayRoom
                        roomId={link}
                        room={room}
                        visibility="public"
                        alreadyAuthorized
                        itemCount={2}
                        availableAnswerModes={[
                            { value: "input", label: ANSWER_MODE_LABELS.input },
                            { value: "card", label: ANSWER_MODE_LABELS.card },
                        ]}
                        isOwner={false}
                        isSignedIn={false}
                    />
                )}
                <div
                    className="col-span-full flex flex-col gap-2"
                    data-detail-words
                >
                    {Array.from({ length }, (_, i) => (
                        <div
                            key={i}
                            className="flex h-8 items-center bg-(--color-background-secondary)"
                        >
                            Word {i}
                        </div>
                    ))}
                </div>
                <Button
                    href={getRoomPath(room, "edit")}
                    prefetch={false}
                    navigation="push"
                    navigationScope="root"
                >
                    Edit detail
                </Button>
                {related.length > 0 && (
                    <Suspense
                        fallback={<span hidden data-related-rooms-pending />}
                    >
                        <FixtureRelatedRooms roomId={link} rooms={related} />
                    </Suspense>
                )}
            </RoomDetailShell>
        </RoomBrowser>
    );
}
