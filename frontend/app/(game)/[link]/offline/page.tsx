import { redirect } from "next/navigation";
import Client from "./Client";
import { getPlaygroundRoom } from "@/lib/room/playground";
import { getTypingAnswer, normalizeAnswerMode } from "@/lib/answer-mode";

export default async function OfflinePlayPage({
    params,
    searchParams,
}: {
    params: Promise<{ link: string }>;
    searchParams: Promise<{
        answerMode?: string | string[];
        [key: string]: string | string[] | undefined;
    }>;
}) {
    const [{ link }, query] = await Promise.all([params, searchParams]);
    const room = await getPlaygroundRoom();

    if (!room) redirect("/" + link);

    const answerMode = normalizeAnswerMode(
        query.answerMode,
        room.items?.some(getTypingAnswer) ?? false,
    );
    const canonicalLink = room.link ?? room.id;
    if (link !== canonicalLink) {
        if (link === room.id)
            redirect("/" + canonicalLink + "/offline?answerMode=" + answerMode);
        redirect("/" + link);
    }

    return (
        <Client
            room={room}
            answerMode={answerMode}
        />
    );
}
