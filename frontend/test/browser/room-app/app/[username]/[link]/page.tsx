import { notFound } from "next/navigation";
import { readUserRoomRoute } from "@/lib/room/user-route";
import Detail from "../../../RoomDetail";
import Edit from "../../../RoomEditor";

export default async function Page({
    params,
}: {
    params: Promise<{ username: string; link: string }>;
}) {
    const { link, subroute } = readUserRoomRoute(await params, "page");
    if (subroute === "edit") return Edit({ params: Promise.resolve({ link }) });
    if (subroute) notFound();
    return Detail({ params: Promise.resolve({ link }) });
}
