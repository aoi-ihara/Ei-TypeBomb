import "server-only";

import { cache } from "react";
import isUUID from "validator/es/lib/isUUID";
import { createAdminClient } from "../db/server";
import { serverError } from "../server-console";

export const getRoomRouteFromLink = cache(async (link: string) => {
    if (!link) return null;

    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select("id, link, user_id, item_count, visibility")
        .eq("link", link)
        .maybeSingle();

    if (error) {
        serverError(
            "failed to resolve room route from link",
            error,
            "DB",
            "room.route_by_link",
        );
        return null;
    }
    if (data) {
        return {
            id: data.id as string,
            ownerId: data.user_id as string,
            itemCount: Number(data.item_count ?? 0),
            visibility: data.visibility,
            link: (data.link as string | null) ?? data.id,
        };
    }

    // Keep previously shared /<ROOM ID> URLs working during the migration.
    if (!isUUID(link, 4)) return null;

    const { data: legacyRoom, error: legacyError } = await supabase
        .from("rooms")
        .select("id, link, user_id, item_count, visibility")
        .eq("id", link)
        .maybeSingle();

    if (legacyError) {
        serverError(
            "failed to resolve legacy room URL",
            legacyError,
            "DB",
            "room.route_by_id",
        );
        return null;
    }
    if (!legacyRoom) return null;

    return {
        id: legacyRoom.id as string,
        ownerId: legacyRoom.user_id as string,
        itemCount: Number(legacyRoom.item_count ?? 0),
        visibility: legacyRoom.visibility,
        link: (legacyRoom.link as string | null) ?? legacyRoom.id,
    };
});
