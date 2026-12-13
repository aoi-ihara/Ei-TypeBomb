"use server";

import { revalidateRoomContent } from "./revalidate";
import { invalidatePublicRooms } from "./get";
import { invalidateRoomDataCache } from "./room-data-cache";
import { getSignInUrl } from "@/lib/auth/sign-in-url";

import { after } from "next/server";
import { createAdminClient } from "../db/server";
import { getUser } from "../auth/session";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { ROOM_PROFILE_SETUP_PATH } from "@/lib/profile/setup-path";
import { getRoomPath } from "./urls";
import { redirect } from "next/navigation";
import { getPostHogClient } from "@/lib/posthog-server";

export const createNewRoom = async () => {
    const userId = await getUser();
    if (!userId) redirect(getSignInUrl());

    // Do not create an ownerless-profile room or fall back after a failed lookup.
    const profile = await getRoomOwnerProfile(userId);
    if (!profile) return ROOM_PROFILE_SETUP_PATH;

    const supabase = await createAdminClient();
    const uuid = crypto.randomUUID();

    const { data, error } = await supabase
        .from("rooms")
        .insert({
            id: uuid,
            user_id: userId,
            visibility: "private",
        })
        .select("id, link")
        .single();

    if (error) {
        console.error(error);
        return null;
    }

    if (!data.id || !data.link) return null;

    await Promise.all([
        invalidatePublicRooms(),
        invalidateRoomDataCache(uuid, data.link),
    ]);
    // Also expires old aliases and lists in the calling browser after a commit.
    revalidateRoomContent();

    after(async () => {
        const posthog = getPostHogClient();
        posthog.capture({
            distinctId: userId,
            event: "room_created",
            properties: {
                room_id: data.id,
                visibility: "private",
                app: "ei-typebomb",
            },
        });
        await posthog.shutdown();
    });

    return getRoomPath(
        { id: data.id, link: data.link, ownerUsername: profile.username },
        "edit",
    );
};
