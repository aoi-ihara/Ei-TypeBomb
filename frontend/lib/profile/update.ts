"use server";

import { serverError } from "@/lib/server-console";
import { redirect, RedirectType } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import { validateDisplayName, validateUsername } from "@/lib/auth/validator";
import { createClient } from "@/lib/db/server";
import { revalidateRoomContent } from "@/lib/room/revalidate";
import { getProfilePath } from "@/lib/room/urls";

type ProfileChanges = {
    username?: string;
    displayName?: string;
    bio?: string;
};

export async function updateProfile(
    ownerId: string,
    currentUsername: string,
    changes: ProfileChanges,
): Promise<string | null> {
    const userId = await getUser();
    if (!userId || userId !== ownerId) return "サインインし直してください。";

    const patch: { username?: string; display_name?: string; bio?: string } =
        {};
    if (changes?.username !== undefined) {
        const error = validateUsername(changes.username);
        if (error) return error;
        patch.username = changes.username;
    }
    if (changes?.displayName !== undefined) {
        const error = validateDisplayName(changes.displayName);
        if (error) return error;
        patch.display_name = changes.displayName.trim();
    }
    if (changes?.bio !== undefined) {
        if (
            typeof changes.bio !== "string" ||
            Array.from(changes.bio).length > 500
        )
            return "自己紹介は500文字以内で入力してください。";
        patch.bio = changes.bio;
    }
    if (!Object.keys(patch).length) return null;

    const client = await createClient();
    const { data, error } = await client
        .from("user_profiles")
        .update(patch)
        .eq("user_id", userId)
        .eq("username", currentUsername)
        .select("username")
        .maybeSingle();

    if (error?.code === "23505")
        return "このユーザー名はすでに使用されています。";
    if (error) {
        serverError("Failed to update profile", error, "DB", "profile.update");
        return "プロフィールを保存できませんでした。もう一度お試しください。";
    }
    if (!data)
        return "プロフィールが変更されました。再読み込みしてからお試しください。";

    revalidateRoomContent();
    if (data.username !== currentUsername) {
        redirect(getProfilePath(data.username), RedirectType.replace);
    }
    return null;
}
