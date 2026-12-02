import { notFound } from "next/navigation";
import { readUserRoute } from "@/lib/room/user-route";
import Detail from "../../RoomDetail";

export default async function Page({ params }: { params: Promise<{ username: string }> }) {
    const route = readUserRoute(await params, "page");
    if (route.kind !== "room") notFound();
    return Detail({ params: Promise.resolve({ link: route.link }) });
}
