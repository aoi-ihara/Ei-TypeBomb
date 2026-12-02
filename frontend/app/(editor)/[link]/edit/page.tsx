import { notFound, redirect } from "next/navigation";
import { getRoomForEditFromLink } from "@/lib/room/get";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { getRoomPath, withRoomQuery } from "@/lib/room/urls";
import { readRoomParams, readRoomRequest, type RoomPageProps } from "../../../(game)/room-request";
import { roomMetadata } from "../../../(game)/room-metadata";
import EditorClient from "./EditorClient";

async function getEditorRoom(link: string, username?: string) {
    const room = await getRoomForEditFromLink(link);
    if (!room?.userId) notFound();
    const profile = await getRoomOwnerProfile(room.userId);
    if (username && profile?.username !== username) notFound();
    return { ...room, ownerUsername: profile?.username };
}

export async function generateMetadata({ params }: Pick<RoomPageProps, "params">) {
    const { link, username } = readRoomParams(await params);
    return roomMetadata(await getEditorRoom(link, username));
}

export default async function Page(props: RoomPageProps) {
    const { link, username, query } = await readRoomRequest(props);
    const room = await getEditorRoom(link, username);
    const canonicalPath = getRoomPath(room, "edit");
    if (canonicalPath !== getRoomPath({ ...room, link, ownerUsername: username }, "edit")) {
        redirect(withRoomQuery(canonicalPath, query));
    }

    const canonicalLink = room.link ?? room.id;
    return <EditorClient key={canonicalLink} link={canonicalLink} initialRoom={room} />;
}
