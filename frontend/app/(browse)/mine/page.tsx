import { redirect } from "next/navigation";
import { getSignInUrl } from "@/lib/auth/sign-in-url";
import { getRoomListData } from "../room-list-data";
import RoomList from "@/components/rooms/RoomList";
import { getUser } from "@/lib/auth/session";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { getProfilePath } from "@/lib/room/urls";

export default async function Page() {
    const userId = await getUser();
    if (!userId) redirect(getSignInUrl());
    const profile = await getRoomOwnerProfile(userId);
    if (profile) redirect(getProfilePath(profile.username));

    const roomListData = await getRoomListData("mine");
    return <RoomList {...roomListData} initialView="mine" />;
}
