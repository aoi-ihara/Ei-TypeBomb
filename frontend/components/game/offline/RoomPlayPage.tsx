import { redirect } from "next/navigation";
import Client from "./Client";
import {
    getPlaygroundDistractorConfig,
    getPlaygroundRoom,
} from "@/lib/room/playground";
import {
    getAnswerModeOptions,
    getOfflineItemMode,
    normalizeAnswerMode,
} from "@/lib/answer-mode";
import { getRoomPath, withRoomQuery } from "@/lib/room/urls";
import { requirePlaygroundRoute } from "@/lib/room/playground-route";
import type { RoomRequest } from "@/lib/room/user-route";

export default async function OfflinePlayPage(request: RoomRequest) {
    const address = await requirePlaygroundRoute(request, "offline");
    const room = await getPlaygroundRoom(address.id);
    if (!room) redirect(withRoomQuery(getRoomPath(address), request.query));

    const items = room.items ?? [];
    const options = getAnswerModeOptions(items, room.disabledFormats);
    const requestedMode = request.query.answerMode;
    const answerMode = normalizeAnswerMode(requestedMode, options);
    if (
        (requestedMode === "selection" || requestedMode === "input") &&
        requestedMode !== answerMode
    ) {
        redirect(
            withRoomQuery(getRoomPath(address, "offline"), {
                ...request.query,
                answerMode,
                ...(options.length > 1 ? { autoStart: "0" } : {}),
            }),
        );
    }
    const usesChoices = items.some(
        (item) =>
            getOfflineItemMode(
                item,
                items,
                answerMode,
                room.disabledFormats,
            ) === "selection",
    );
    const distractorConfig = usesChoices
        ? await getPlaygroundDistractorConfig(room)
        : undefined;

    return (
        <div className="contents" data-page-without-header>
            <Client
                room={{
                    ...room,
                    distractorConfig,
                    ownerUsername: address.ownerUsername,
                }}
                answerMode={answerMode}
                autoStart={
                    options.length === 1 ||
                    (requestedMode === answerMode &&
                        request.query.autoStart !== "0")
                }
                visibility={address.visibility}
            />
        </div>
    );
}
