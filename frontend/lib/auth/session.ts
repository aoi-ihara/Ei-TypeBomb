"use server";

import { cache } from "react";
import { createClient } from "@/lib/db/server";
import { serverError } from "@/lib/server-console";

const currentUser = cache(async () => {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();

    if (error) {
        if (error.name !== "AuthSessionMissingError") {
            serverError("failed to get user", error, "AUTH", "auth.get_user");
        }
        return null;
    }
    return data.user ?? null;
});

export const getSession = async () => {
    const supabase = await createClient({
        next: { tags: ["current-session"] },
    });
    const { data, error } = await supabase.auth.getSession();
    if (error) {
        if (error.name !== "AuthSessionMissingError") {
            serverError(
                "failed to get session",
                error,
                "AUTH",
                "auth.get_session",
            );
        }
        return;
    }
    if (!data.session?.user) return null;
    return data.session.user.id;
};

// Only for public/unlisted page presentation. Do not use this lightweight
// JWT check to authorize private data, service-role queries or mutations.
const verifiedClaims = cache(async () => {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    return error ? null : (data?.claims ?? null);
});

export const getClaimedViewerId = async () => {
    const claims = await verifiedClaims();
    return typeof claims?.sub === "string" ? claims.sub : null;
};

// Call only with the ID returned by getUser(), so the claims are tied to the
// account verified by the Auth service as well as to this browser session.
export const getVerifiedSessionIdForUser = async (userId: string) => {
    const claims = await verifiedClaims();
    return claims?.sub === userId && typeof claims.session_id === "string"
        ? claims.session_id
        : null;
};

export const getUser = async () => (await currentUser())?.id ?? null;

export const getUserDetails = async () => {
    const user = await currentUser();
    if (!user) return null;
    return {
        id: user.id,
        email: user.email ?? null,
        displayName:
            user.user_metadata?.display_name ??
            user.user_metadata?.full_name ??
            user.user_metadata?.name ??
            null,
    };
};
