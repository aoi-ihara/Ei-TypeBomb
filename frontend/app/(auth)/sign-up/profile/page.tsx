import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { PROFILE_SETUP_PATH, ROOM_PROFILE_SETUP_PATH } from "@/lib/profile/setup-path";
import ProfileSetupForm from "@/components/account/ProfileSetupForm";

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<{ createRoom?: string | string[] }>;
}) {
    const createRoom = (await searchParams).createRoom === "true";
    const userId = await getUser();
    if (!userId) {
        const next = createRoom ? ROOM_PROFILE_SETUP_PATH : PROFILE_SETUP_PATH;
        redirect("/sign-in?next=" + encodeURIComponent(next));
    }
    if (await getRoomOwnerProfile(userId)) redirect("/mine");

    return <ProfileSetupForm createRoom={createRoom} />;
}
