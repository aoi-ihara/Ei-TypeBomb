import type { Metadata } from "next";
import { getRoomPageDataFromLink } from "@/lib/room/get";
import { getRoomPath } from "@/lib/room/urls";
import type { RoomRoute } from "./urls";

const DEFAULT_DESCRIPTION =
    "好きな単語リストで、友達と一緒にタイピングゲームをプレイしながら単語を覚えられるオンラインゲーム。";

export function roomMetadata(
    room: {
        title?: string | null;
        explanation?: string | null;
        visibility?: string;
    },
    canonicalPath?: string,
): Metadata {
    const title = room.title?.trim() ? `${room.title.trim()} - ETB` : "ETB";
    const description = room.explanation?.trim() || DEFAULT_DESCRIPTION;

    return {
        title,
        description,
        alternates: canonicalPath ? { canonical: canonicalPath } : undefined,
        robots:
            room.visibility === "public"
                ? undefined
                : { index: false, follow: false },
        openGraph: { title, description, url: canonicalPath },
        twitter: { title, description },
    };
}

export async function generateMetadata({
    link,
    username,
}: RoomRoute): Promise<Metadata> {
    const result = await getRoomPageDataFromLink(link, username ?? undefined);

    if (!result) return {};
    if (!result.room) return { robots: { index: false, follow: false } };

    return roomMetadata(
        result.room,
        getRoomPath({
            id: result.id,
            link: result.link,
            ownerUsername: result.author?.username,
        }),
    );
}
