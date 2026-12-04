import { notFound, redirect } from "next/navigation";
import RoomDetailShell from "./RoomDetailShell";
import { Icon } from "@/components/ui/Icon";
import { getRoomPageDataFromLink } from "@/lib/room/get";
import PlayRoom from "./PlayRoom";
import RoomShareActions from "./RoomShareActions";
import RoomSaveAction from "./RoomSaveAction";
import RoomTagPreview from "./RoomTagPreview";
import { isBetaEnvironment } from "@/lib/beta-access";
import { getTypingAnswer } from "@/lib/answer-mode";
import { getProfilePath, getRoomPath, withRoomQuery } from "@/lib/room/urls";
import RoomBrowser from "@/components/layout/RoomBrowser";
import Shell from "@/components/layout/Shell";
import RoomPasswordGate from "./RoomPasswordGate";
import type { RoomRequest } from "@/lib/room/user-route";
import Button from "@/components/ui/Button";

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

    const title = room.title || "ルーム";
    const items = room.items ?? [];
    const hasTypingAnswers = items.some(
        (item) => getTypingAnswer(item) !== null,
    );

    return (
        <RoomBrowser signedIn={result.isSignedIn}>
            <RoomDetailShell title={title} roomId={result.id}>
                <section className="w-full flex-col flex gap-4">
                    <div className="flex w-full p-4 flex-col gap-4 rounded-lg bg-(--color-background-secondary)">
                        {room.explanation && (
                            <div
                                className="line-clamp-3 wrap-anywhere"
                                data-cursor="text"
                            >
                                {room.explanation}
                            </div>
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
                                    個の単語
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
                    {author && (
                        <Button
                            variant="text"
                            font="mono"
                            href={getProfilePath(author.username)}
                            className="self-start underline"
                        >
                            @{author.username}
                        </Button>
                    )}
                    <RoomShareActions
                        roomPath={canonicalPath}
                        roomId={result.id}
                        visibility={room.visibility ?? "unlisted"}
                    />
                    {result.isSignedIn &&
                        (room.visibility === "public" ||
                            room.visibility === "unlisted" ||
                            isOwner) && (
                            <RoomSaveAction
                                key={`save-${result.id}`}
                                roomId={result.id}
                        visibility={room.visibility ?? "unlisted"}
                            />
                        )}
                    {isBetaEnvironment() && result.isSignedIn && process.env.JEV_API_KEY && (
                        <RoomTagPreview
                            key={`tag-preview-${result.id}`}
                            input={{
                                title: room.title ?? "",
                                explanation: room.explanation ?? "",
                                words: items.map(({ prompt, answer }) => ({ prompt, answer })),
                            }}
                        />
                    )}
                </section>

                <PlayRoom
                    roomId={result.id}
                        visibility={room.visibility ?? "unlisted"}
                    room={address}
                    alreadyAuthorized={result.authorized}
                    itemCount={itemCount}
                    hasTypingAnswers={hasTypingAnswers}
                    isOwner={isOwner}
                />

                <section className="flex w-full flex-col gap-4 rounded-lg bg-(--color-background-secondary) px-4 py-4">
                    {items.length > 0 ? (
                        items.map((item, index) => (
                            <div
                                key={item.id}
                                className={`grid font-serif grid-cols-2 ${index !== 0 && "border-t border-(--color-border) pt-4"}`}
                            >
                                <span
                                    className="w-full line-clamp-1"
                                    data-cursor="text"
                                >
                                    {item.prompt}
                                </span>
                                <span
                                    className="w-full line-clamp-1"
                                    data-cursor="text"
                                >
                                    {item.answer}
                                </span>
                            </div>
                        ))
                    ) : (
                        <p className="opacity-50 italic" data-cursor="text">
                            単語なし
                        </p>
                    )}
                </section>
            </RoomDetailShell>
        </RoomBrowser>
    );
}
