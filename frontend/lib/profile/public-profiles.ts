import "server-only";

import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { serverError } from "@/lib/server-console";

// Public data reads work without cookies in ISR, MCP and anonymous requests.
const createPublicClient = () =>
    createClient(
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE!,
        { auth: { autoRefreshToken: false, persistSession: false } },
    );

const profilesTable = "user_profiles";

type PublicProfile = {
    userId: string;
    username: string;
    displayName: string;
    bio: string;
};

type PublicProfileRow = {
    user_id: string;
    username: string;
    display_name: string;
    bio: string;
};

export const getPublicProfile = cache(async (username: string) => {
    const supabase = createPublicClient();
    const { data, error } = await supabase
        .from(profilesTable)
        .select("user_id, username, display_name, bio")
        .eq("username", username)
        .maybeSingle();

    if (error)
        throw new Error("Failed to load public profile", { cause: error });
    const row = data as PublicProfileRow | null;
    if (!row) return null;
    const profile: PublicProfile = {
        userId: row.user_id,
        username: row.username,
        displayName: row.display_name,
        bio: row.bio,
    };
    return profile;
});

export const getRoomOwnerProfile = cache(async (ownerId: string) => {
    const supabase = createPublicClient();
    const { data, error } = await supabase
        .from(profilesTable)
        .select("username, display_name")
        .eq("user_id", ownerId)
        .maybeSingle();

    // A failed lookup must not be treated as proof that the profile is absent.
    if (error)
        throw new Error("Failed to load room owner profile", { cause: error });
    return data as Pick<PublicProfileRow, "username" | "display_name"> | null;
});

export const getUsernamesByUserId = async (userIds: string[]) => {
    const usernames = new Map<string, string>();
    if (userIds.length === 0) return usernames;

    const supabase = createPublicClient();
    const uniqueIds = [...new Set(userIds)];
    // Bound the PostgREST URL length and avoid the API's default row cap.
    for (let offset = 0; offset < uniqueIds.length; offset += 100) {
        const { data, error } = await supabase
            .from(profilesTable)
            .select("user_id, username")
            .in("user_id", uniqueIds.slice(offset, offset + 100));
        if (error) {
            serverError(
                "failed to load public usernames for room list",
                error,
                "DB",
                "profile.public_usernames",
            );
            continue;
        }
        for (const profile of data)
            usernames.set(profile.user_id, profile.username);
    }
    return usernames;
};
