import { notFound } from "next/navigation";
import Detail from "../../../RoomDetail";
import Edit from "../../../RoomEditor";

export default async function Page({ params }: { params: Promise<{ username: string; link: string }> }) {
    const { username, link } = await params;
    if (username.startsWith("@")) return Detail({ params: Promise.resolve({ link }) });
    if (link !== "edit") notFound();
    return Edit({ params: Promise.resolve({ link: username }) });
}
