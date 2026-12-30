import { serverError } from "@/lib/server-console";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/db/server";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import {
    getOwnedRoomIdsForUser,
    getSavedRoomIdsForUser,
} from "@/lib/room/list-queries";

// Every response contains viewer-specific state. It must never enter the CDN,
// browser HTTP cache, or a shared Next.js data cache.
export const dynamic = "force-dynamic";

const headers = {
    "Cache-Control": "private, no-store, max-age=0",
};

export async function GET() {
    try {
        const supabase = await createClient();
        const { data, error } = await supabase.auth.getUser();
        // Only an explicitly absent session is a verified guest. Auth service
        // failures must not silently select the guest learning namespace.
        if (error && error.name !== "AuthSessionMissingError") {
            if (!error.status || error.status >= 500)
                serverError(
                    "Room viewer identity unavailable",
                    error,
                    "AUTH",
                    "room.viewer_identity",
                );
            return NextResponse.json(
                { error: "Viewer information is temporarily unavailable" },
                { status: 503, headers },
            );
        }
        if (error?.name === "AuthSessionMissingError") {
            return NextResponse.json(
                { currentUser: null, ownedRoomIds: [], savedRoomIds: [] },
                { headers },
            );
        }
        if (!data?.user) {
            serverError(
                "Room viewer identity missing",
                undefined,
                "AUTH",
                "room.viewer_identity",
            );
            return NextResponse.json(
                { error: "Viewer information is temporarily unavailable" },
                { status: 503, headers },
            );
        }
        const user = data.user;
        const currentUser = {
            id: user.id,
            email: user.email ?? null,
            displayName:
                user.user_metadata?.display_name ??
                user.user_metadata?.full_name ??
                user.user_metadata?.name ??
                null,
        };

        const [ownedRooms, savedRoomIds, profile] = await Promise.all([
            getOwnedRoomIdsForUser(currentUser.id),
            getSavedRoomIdsForUser(currentUser.id),
            getRoomOwnerProfile(currentUser.id).catch(() => null),
        ]);

        // A transient DB failure must not be mistaken for a guest session.
        if (!ownedRooms || !savedRoomIds) {
            return NextResponse.json(
                { error: "Viewer information is temporarily unavailable" },
                { status: 503, headers },
            );
        }

        return NextResponse.json(
            {
                currentUser: { ...currentUser, username: profile?.username },
                ownedRoomIds: ownedRooms.map((room) => room.id),
                savedRoomIds,
            },
            { headers },
        );
    } catch (error) {
        serverError(
            "Failed to load public feed viewer state",
            error,
            "REQ",
            "room.viewer_request",
        );
        return NextResponse.json(
            { error: "Viewer information is temporarily unavailable" },
            { status: 503, headers },
        );
    }
}
