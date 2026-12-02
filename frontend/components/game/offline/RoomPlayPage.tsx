import { redirect } from "next/navigation";
import Client from "./Client";
import { getPlaygroundRoom } from "@/lib/room/playground";
import { getTypingAnswer, normalizeAnswerMode } from "@/lib/answer-mode";
import { getRoomPath, withRoomQuery } from "@/lib/room/urls";
import { requirePlaygroundRoute } from "@/lib/room/playground-route";
import { readRoomRequest, type RoomPageProps } from "@/lib/room/room-request";

export default async function OfflinePlayPage(props: RoomPageProps) {
    const request = await readRoomRequest(props);
    const address = await requirePlaygroundRoute(request, "offline");
    const room = await getPlaygroundRoom(address.id);
    if (!room) redirect(withRoomQuery(getRoomPath(address), request.query));

    const answerMode = normalizeAnswerMode(
        request.query.answerMode,
        room.items?.some(getTypingAnswer) ?? false,
    );
    return <Client room={{ ...room, ownerUsername: address.ownerUsername }} answerMode={answerMode} />;
}
