import { serverError } from "@/lib/server-console";
import { ROOM_ITEMS_SELECT } from "../../../backend/shared/room";
import type { createAdminClient } from "../db/server";
import type { Item } from "../../type";
import { prepareItemReadings } from "./readings";

export async function prepareRoomUpdate(
    db: Awaited<ReturnType<typeof createAdminClient>>,
    id: string,
    userId: string,
    items?: Item[],
    expectedVersion?: number,
) {
    const { data, error } = await db
        .from("rooms")
        .select(`${ROOM_ITEMS_SELECT}, edit_version, link, visibility`)
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
    if (error)
        serverError(
            "Failed to load room before update",
            error,
            "DB",
            "room.prepare_update",
        );
    if (error || !data) return { status: "error" } as const;
    if (
        expectedVersion !== undefined &&
        data.edit_version !== expectedVersion
    ) {
        return { status: "conflict" } as const;
    }
    const stored = data.items ?? [];
    return {
        status: "ready",
        items: await prepareItemReadings(
            items ?? stored,
            stored,
            undefined,
            () => {
                serverError(
                    "Failed to generate reading",
                    undefined,
                    "SERVER",
                    "room.generate_reading",
                );
            },
        ),
        editVersion: data.edit_version as number,
        previousLink: data.link as string | null,
        previousVisibility: data.visibility as string,
    } as const;
}
