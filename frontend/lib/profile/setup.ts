"use server";

import { serverError } from "@/lib/server-console";
import { createClient } from "@/lib/db/server";
import { getUser } from "@/lib/auth/session";
import { validateDisplayName, validateUsername } from "@/lib/auth/validator";
import { revalidateRoomContent } from "@/lib/room/revalidate";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
    SIGNUP_CONFIRM_COOKIE,
    SIGNUP_CONFIRM_PATH,
    readSignupCredential,
} from "@/lib/auth/signup-confirm-state";

/** Complete a missing profile without changing an existing profile. */
export async function completeProfile(
    username: string,
    displayName: string,
): Promise<string | null> {
    const userId = await getUser();
    if (!userId) return "サインインし直してください。";

    const validation =
        validateDisplayName(displayName) ?? validateUsername(username);
    if (validation) return validation;

    return writeProfile(await createClient(), userId, username, displayName);
}

async function writeProfile(
    client: Awaited<ReturnType<typeof createClient>>,
    userId: string,
    username: string,
    displayName: string,
): Promise<string | null> {
    const lookup = () =>
        client
            .from("user_profiles")
            .select("user_id")
            .eq("user_id", userId)
            .maybeSingle();
    const existing = await lookup();
    if (existing.error) {
        serverError(
            "Failed to load profile",
            existing.error,
            "DB",
            "profile.setup_lookup",
        );
        return "プロフィールを確認できませんでした。再度お試しください。";
    }
    if (existing.data) return null;

    const { error } = await client.from("user_profiles").insert({
        // The database defaults user_id to auth.uid(); authenticated clients
        // only have INSERT grants for profile fields.
        username,
        display_name: displayName.trim(),
    });
    if (error) {
        if (error.code === "23505") {
            // Another request may already have completed this account's profile.
            const current = await lookup();
            if (!current.error && current.data) return null;
            if (!current.error)
                return "このユーザー名はすでに使用されています。";
            serverError(
                "Failed to resolve profile conflict",
                current.error,
                "DB",
                "profile.setup_conflict_lookup",
            );
            return "プロフィールを設定できませんでした。再度お試しください。";
        }
        serverError("Failed to complete profile", error, "DB", "profile.setup");
        return "プロフィールを設定できませんでした。再度お試しください。";
    }

    revalidateRoomContent();
    return null;
}

/** Only the explicit profile form submission can consume a signup credential. */
export async function confirmSignupProfile(
    username: string,
    displayName: string,
): Promise<{ error: string }> {
    const validation =
        validateDisplayName(displayName) ?? validateUsername(username);
    if (validation) return { error: validation };
    const jar = await cookies();
    const credential = readSignupCredential(
        jar.get(SIGNUP_CONFIRM_COOKIE)?.value,
    );
    if (!credential)
        return { error: "確認リンクが無効です。もう一度お試しください。" };
    const client = await createClient();
    const available = await client
        .from("user_profiles")
        .select("username")
        .eq("username", username)
        .maybeSingle();
    if (available.error) {
        serverError(
            "Failed to check username availability",
            available.error,
            "DB",
            "profile.username_lookup",
        );
        return {
            error: "ユーザー名を確認できませんでした。再度お試しください。",
        };
    }
    if (available.data)
        return { error: "このユーザー名はすでに使用されています。" };
    const result =
        credential.kind === "hash"
            ? await client.auth.verifyOtp({
                  token_hash: credential.value,
                  type: "signup",
              })
            : await client.auth.exchangeCodeForSession(credential.value);
    const session = result.data?.session;
    if (result.error || !session?.user?.id)
        return { error: "確認リンクが無効か、有効期限が切れています。" };
    jar.set(SIGNUP_CONFIRM_COOKIE, "", {
        path: SIGNUP_CONFIRM_PATH,
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        maxAge: 0,
    });
    // Never derive the profile owner from the browser's pre-existing session.
    let error: string | null;
    try {
        error = await writeProfile(
            client,
            session.user.id,
            username,
            displayName,
        );
    } catch (cause) {
        serverError(
            "Failed to confirm signup profile",
            cause,
            "AUTH",
            "profile.confirm_signup",
        );
        error = "プロフィールを設定できませんでした。再度お試しください。";
    }
    // Server-side redirect prevents a cookie-triggered RSC rerender from
    // taking the browser back to the expired confirmation route.
    redirect(error ? "/sign-up/profile?retry=true" : "/mine");
}
