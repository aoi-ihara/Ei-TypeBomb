import Detail from "../../RoomDetail";

export default async function Page({ params }: { params: Promise<{ username: string }> }) {
    const { username } = await params;
    return Detail({ params: Promise.resolve({ link: username }) });
}
