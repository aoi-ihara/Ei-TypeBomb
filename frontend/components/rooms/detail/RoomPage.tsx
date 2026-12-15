import { notFound, redirect } from "next/navigation";
import RoomDetailShell from "./RoomDetailShell";
import { Icon } from "@/components/ui/Icon";
import { getRoomPageDataFromLink } from "@/lib/room/get";
import PlayRoom from "./PlayRoom";
import RoomShareActions from "./RoomShareActions";
import RoomSaveAction from "./RoomSaveAction";
import { getAnswerModeOptions } from "@/lib/answer-mode";
import { getRoomPath, withRoomQuery } from "@/lib/room/urls";
import { getEtbUrl } from "@/lib/config/base-url";
import Shell from "@/components/layout/Shell";
import RoomPasswordGate from "./RoomPasswordGate";
import RoomExplanation from "./RoomExplanation";
import type { RoomRequest } from "@/lib/room/user-route";
import RoomAuthorLink from "./RoomAuthorLink";
import RoomWordList from "./RoomWordList";
import { Suspense } from "react";
import RelatedRooms from "./RelatedRooms";
import { getRelatedRooms } from "@/lib/room/related-rooms";

export default async function RoomPage({ link, username, query }: RoomRequest) {
    const result = await getRoomPageDataFromLink(link, username ?? undefined);
    if (!result) notFound();

    if (result.requiresPassword && !result.authorized) {
        return (
            <div className="w-full" data-room-password-gate>
                <Shell title="パスワードを入力" size="medium" animateAppear>
                    <RoomPasswordGate roomId={result.id} />
                </Shell>
            </div>
        );
    }

    if (!result.room) notFound();
    const { room, itemCount, isOwner, author } = result;
    const address = {
        id: result.id,
        link: result.link,
        ownerUsername: author?.username,
    };
    const canonicalPath = getRoomPath(address);
    if (
        canonicalPath !==
        getRoomPath({ ...address, link, ownerUsername: username })
    ) {
        redirect(withRoomQuery(canonicalPath, query));
    }

    const title = room.title || "セット";
    const items = room.items ?? [];
    const availableAnswerModes = getAnswerModeOptions(
        items,
        room.disabledFormats,
    );

    return (
        <RoomDetailShell title={title} roomId={result.id}>
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
                <section className="order-1 w-full flex-col flex gap-4">
                    <div className="flex w-full p-4 flex-col gap-4 rounded-lg bg-(--color-background-secondary)">
                        {room.explanation && (
                            <RoomExplanation
                                key={result.id}
                                explanation={room.explanation}
                            />
                        )}
                        <div className="flex items-end gap-2">
                            <Icon name="usersRound" />
                            <span
                                className="flex gap-1 items-center"
                                data-cursor="text"
                            >
                                <span className="opacity-50 text-sm">最大</span>
                                <span className="font-bold font-mono">
                                    {room.maxPlayers ?? 2}
                                </span>
                                <span className="opacity-50 text-sm">人</span>
                            </span>
                        </div>
                        <div className="flex items-end gap-2">
                            <Icon name="playingCardsFan" />
                            <span
                                className="flex gap-1 items-center"
                                data-cursor="text"
                            >
                                <span className="font-bold font-mono">
                                    {itemCount}
                                </span>
                                <span className="opacity-50 text-sm">
                                    個の問題
                                </span>
                            </span>
                        </div>
                        <div className="flex items-end gap-2 font-bold">
                            <Icon
                                name={
                                    room.visibility === "public"
                                        ? "earth"
                                        : room.visibility === "unlisted"
                                          ? "link"
                                          : "lock"
                                }
                            />
                            <span
                                className="flex gap-1 items-center"
                                data-cursor="text"
                            >
                                <span className="font-bold font-mono">
                                    {room.visibility === "public"
                                        ? "公開"
                                        : room.visibility === "unlisted"
                                          ? "限定公開"
                                          : "非公開"}
                                </span>
                            </span>
                        </div>
                    </div>
                    {author && <RoomAuthorLink username={author.username} />}
                    <div className="flex w-full items-start gap-4">
                        {result.isSignedIn &&
                            (room.visibility === "public" ||
                                room.visibility === "unlisted" ||
                                isOwner) && (
                                <RoomSaveAction
                                    key={result.id}
                                    roomId={result.id}
                                    visibility={room.visibility ?? "unlisted"}
                                />
                            )}
                        <RoomShareActions
                            roomUrl={getEtbUrl(canonicalPath)}
                            roomId={result.id}
                            visibility={room.visibility ?? "unlisted"}
                        />
                    </div>
                </section>

                <RoomWordList
                    key={result.id}
                    words={items.map(({ id, prompt, answer }) => [
                        id,
                        prompt,
                        answer,
                    ])}
                />
            </div>
            <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
                <div className="order-2 w-full">
                    <PlayRoom
                        roomId={result.id}
                        visibility={room.visibility ?? "unlisted"}
                        room={address}
                        alreadyAuthorized={result.authorized}
                        itemCount={itemCount}
                        availableAnswerModes={availableAnswerModes}
                        isOwner={isOwner}
                        isSignedIn={result.isSignedIn}
                    />
                </div>
                <Suspense fallback={<span hidden data-related-rooms-pending />}>
                    <RelatedRoomSection roomId={result.id} />
                </Suspense>
            </div>
        </RoomDetailShell>
    );
}

async function RelatedRoomSection({ roomId }: { roomId: string }) {
    const rooms = await getRelatedRooms(roomId);
    if (!rooms.length) return null;
    return (
        <div className="order-4 w-full">
            <RelatedRooms rooms={rooms} />
        </div>
    );
}
