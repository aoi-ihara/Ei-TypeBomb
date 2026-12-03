import { redirect } from "next/navigation";
import Client from "./Client";
import { getPlaygroundRoom } from "@/lib/room/playground";
import { getTypingAnswer, normalizeAnswerMode } from "@/lib/answer-mode";
import { getRoomPath, withRoomQuery } from "@/lib/room/urls";
import { requirePlaygroundRoute } from "@/lib/room/playground-route";
import type { RoomRequest } from "@/lib/room/user-route";

export default async function OfflinePlayPage(request: RoomRequest) {
    const address = await requirePlaygroundRoute(request, "offline");
    const room = await getPlaygroundRoom(address.id);
    if (!room) redirect(withRoomQuery(getRoomPath(address), request.query));

    const answerMode = normalizeAnswerMode(
        request.query.answerMode,
        room.items?.some(getTypingAnswer) ?? false,
    );
    return (
        <div className="contents" data-page-without-header>
            <Client room={{ ...room, ownerUsername: address.ownerUsername }} answerMode={answerMode} visibility={address.visibility} />
        </div>
    );
}
