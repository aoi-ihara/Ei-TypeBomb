"use server";

import { createClient } from "@/lib/db/server";
import { getUser } from "@/lib/auth/session";
import { validateDisplayName, validateUsername } from "@/lib/auth/validator";
import { revalidateRoomContent } from "@/lib/room/revalidate";

/** Complete a missing profile without changing an existing profile. */
export async function completeProfile(username: string, displayName: string): Promise<string | null> {
    const userId = await getUser();
    if (!userId) return "サインインし直してください。";

    const validation = validateDisplayName(displayName) ?? validateUsername(username);
    if (validation) return validation;

    const client = await createClient();
    const lookup = () => client.from("user_profiles")
        .select("user_id").eq("user_id", userId).maybeSingle();
    const existing = await lookup();
    if (existing.error) return "プロフィールを確認できませんでした。再度お試しください。";
    if (existing.data) return null;

    const { error } = await client.from("user_profiles").insert({
        user_id: userId,
        username,
        display_name: displayName.trim(),
    });
    if (error) {
        if (error.code === "23505") {
            // Another request may already have completed this account's profile.
            const current = await lookup();
            if (!current.error && current.data) return null;
            if (!current.error) return "このユーザー名はすでに使用されています。";
        }
        console.error("Failed to complete profile", error.code);
        return "プロフィールを設定できませんでした。再度お試しください。";
    }

    revalidateRoomContent();
    return null;
}
