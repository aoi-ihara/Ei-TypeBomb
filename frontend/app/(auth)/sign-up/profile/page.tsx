import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import {
    PROFILE_SETUP_PATH,
    ROOM_PROFILE_SETUP_PATH,
} from "@/lib/profile/setup-path";
import ProfileSetupForm from "@/components/account/ProfileSetupForm";

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<{
        createRoom?: string | string[];
        retry?: string | string[];
    }>;
}) {
    const query = await searchParams;
    const createRoom = query.createRoom === "true";
    const userId = await getUser();
    if (!userId) {
        const next = createRoom ? ROOM_PROFILE_SETUP_PATH : PROFILE_SETUP_PATH;
        redirect("/sign-in?next=" + encodeURIComponent(next));
    }
    const profile = await getRoomOwnerProfile(userId);
    if (profile && !createRoom) redirect("/mine");

    // A profile can be saved while the room creation request is still pending.
    // Keep the setup route mounted until the form navigates to the editor.
    return (
        <ProfileSetupForm
            createRoom={createRoom}
            hasProfile={Boolean(profile)}
            initialError={
                query.retry === "true"
                    ? "プロフィールを設定できませんでした。再度お試しください。"
                    : ""
            }
        />
    );
}
