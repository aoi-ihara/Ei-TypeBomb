"use server";

import { orderedDisabledFormats } from "../../../backend/shared/study-formats";
import { ROOM_ITEMS_SELECT } from "../../../backend/shared/room";
import { cache } from "react";
import { after } from "next/server";
import { getSignInUrl } from "@/lib/auth/sign-in-url";

import { createAdminClient } from "../db/server";
import { getClaimedViewerId, getUser } from "../auth/session";
import { isPrivateRoomRevisionAuthorized } from "./auth";
import { readRoomAccess } from "./room-access";
import { addPublicRoomUsernames, getOwnedRoomsForUser } from "./list-queries";
import { getRoomRouteFromLink as getRoomRouteData } from "./route-data";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import type { Item, Room } from "@/type";
import {
    rankPublicRooms,
    type RoomRecommendationStats,
} from "./recommendation";
import {
    readPublicRoomsCache,
    writePublicRoomsCache,
    invalidatePublicRoomsCache,
} from "./public-rooms-cache";
import {
    readRoomDataCache,
    writeRoomDataCache,
    type CacheableRoomData,
} from "./room-data-cache";
import isUUID from "validator/es/lib/isUUID";
import { redirect } from "next/navigation";
import { serverError, serverLog } from "../server-console";

type PublicRoomRpcRow = {
    id: string;
    title: string | null;
    explanation: string | null;
    max_players: number | null;
    bomb_count: number | null;
    created_at: string | null;
    updated_at: string | null;
    link: string | null;
    game_duration: number | null;
    item_count: number | null;
    play_count: number | string | null;
    recent_play_count: number | string | null;
    save_count: number | string | null;
};

export const getRoomRouteFromLink = async (link: string) => {
    const room = await getRoomRouteData(link);
    if (!room) return null;
    if (
        room.visibility === "private" &&
        room.ownerId !== (await getUser()) &&
        !(await readRoomAccess(room.id))?.has_password
    )
        return null;
    return { id: room.id, link: room.link };
};

const ROOM_PAGE_COLUMNS = `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, ${ROOM_ITEMS_SELECT}, link, game_duration, visibility, edit_version`;

// Public and unlisted contents may be cached; private rows are always
// resolved directly from Supabase before applying request-specific auth.
type RoomPageRow = Omit<CacheableRoomData, "visibility"> & {
    visibility: "public" | "unlisted" | "private";
    edit_version?: number;
};

// Request-local deduplication for metadata/page; browser reuse is Next Router Cache.
type RoomPageData = {
    id: string;
    link: string;
    requiresPassword: boolean;
    authorized: boolean;
    isSignedIn: boolean;
    isOwner: boolean;
    room: Room | null;
    itemCount: number;
    author: Awaited<ReturnType<typeof getRoomOwnerProfile>>;
};

const getCachedRoomPageDataFromLink = cache(
    async (link: string, username?: string): Promise<RoomPageData | null> => {
        if (!link || (!username && link.startsWith("@"))) return null;

        // Cache only the shared room content, never owner/auth/password state.
        // Auth is evaluated on every request, including Redis hits.
        const [cached, claimedViewerId] = await Promise.all([
            readRoomDataCache(link),
            getClaimedViewerId(),
        ]);
        let data: RoomPageRow | null = cached.room;
        if (data) {
            // Redis can contain content from an earlier visibility or alias.
            const current = await getRoomRouteData(link);
            if (
                current?.id !== data.id ||
                current.visibility !== data.visibility ||
                current.link !== (data.link ?? data.id)
            )
                data = null;
        }

        if (!data) {
            const supabase = await createAdminClient();
            const { data: byLink, error } = await supabase
                .from("rooms")
                .select(ROOM_PAGE_COLUMNS)
                .eq("link", link)
                .maybeSingle();

            if (error) {
                serverError(
                    "failed to fetch room page data",
                    error,
                    "DB",
                    "room.page_data_by_link",
                );
                return null;
            }

            data = byLink as RoomPageRow | null;
            if (!data && isUUID(link, 4)) {
                const { data: legacyRoom, error: legacyError } = await supabase
                    .from("rooms")
                    .select(ROOM_PAGE_COLUMNS)
                    .eq("id", link)
                    .maybeSingle();

                if (legacyError) {
                    serverError(
                        "failed to fetch legacy room page data",
                        legacyError,
                        "DB",
                        "room.page_data_by_id",
                    );
                    return null;
                }
                data = legacyRoom as RoomPageRow | null;
            }

            // Private rooms are deliberately excluded from the shared cache.
            if (data && cached.generation !== null) {
                const fresh = data;
                after(() => writeRoomDataCache(link, fresh, cached.generation));
            }
        }

        if (!data) return null;

        // Public/unlisted content is already readable by anyone. The verified JWT
        // is used only for the owner UI hint; editing still rechecks getUser().
        // Private content continues to require a fresh Auth lookup.
        const userId =
            data.visibility === "private" ? await getUser() : claimedViewerId;
        const isOwner = userId !== null && data.user_id === userId;
        const isPrivate = data.visibility === "private";
        const authorized =
            isOwner ||
            !isPrivate ||
            (data.edit_version !== undefined &&
                (await isPrivateRoomRevisionAuthorized(
                    data.id,
                    data.edit_version,
                )));
        const requiresPassword =
            isPrivate &&
            !authorized &&
            (await readRoomAccess(data.id))?.has_password === true;
        if (!authorized && !requiresPassword) return null;
        const canViewDetails = authorized;
        // Legacy password gates require no owner lookup and reveal no new URL.
        const author =
            (canViewDetails || username) && data.user_id
                ? await getRoomOwnerProfile(data.user_id)
                : null;
        // Only public rooms with a known owner profile may correct a wrong handle.
        // Do not disclose canonical addresses for unlisted or private rooms.
        if (
            username &&
            author?.username !== username &&
            (data.visibility !== "public" || !author?.username)
        )
            return null;

        const items = Array.isArray(data.items) ? (data.items as Item[]) : [];

        const room: Room | null = canViewDetails
            ? {
                  id: data.id,
                  title: data.title ?? undefined,
                  userId: data.user_id ?? undefined,
                  explanation: data.explanation ?? undefined,
                  maxPlayers: data.max_players ?? 2,
                  bombCount: data.bomb_count ?? null,
                  disabledFormats: orderedDisabledFormats(
                      data.disabled_formats,
                  ),
                  gameDuration: data.game_duration ?? 20,
                  createdAt: data.created_at ?? undefined,
                  updatedAt: data.updated_at ?? undefined,
                  items,
                  itemCount: items.length,
                  link: data.link ?? undefined,
                  visibility: data.visibility,
              }
            : null;

        return {
            id: data.id,
            link: data.link ?? data.id,
            requiresPassword,
            authorized,
            isSignedIn: userId !== null,
            isOwner,
            room,
            itemCount: canViewDetails ? items.length : 0,
            author: canViewDetails ? author : null,
        };
    },
);

export const getRoomPageDataFromLink = async (
    link: string,
    username?: string,
) => getCachedRoomPageDataFromLink(link, username);

export const getRoomStatusFromId = async (id: string) => {
    if (!isUUID(id, 4)) return null;

    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select("id, visibility")
        .eq("id", id)
        .maybeSingle();

    if (error) {
        serverError("failed to fetch room status", error, "DB", "room.status");
        return null;
    }
    if (!data) return null;

    return data.visibility === "private";
};

// Only deduplicate simultaneous reads in this process. The long-lived cache
// must be shared across Vercel instances and invalidated across deployments.
let publicRoomsRequest: Promise<Room[]> | null = null;

export const invalidatePublicRooms = async () => {
    publicRoomsRequest = null;
    await invalidatePublicRoomsCache();
};

// Return fresh objects so callers cannot mutate a shared response.
const clonePublicRooms = (rooms: Room[]): Room[] =>
    rooms.map((room) => ({ ...room, items: [...(room.items ?? [])] }));

export const getPublicRooms = async (
    options: { failOnError?: boolean } = {},
): Promise<Room[]> => {
    if (publicRoomsRequest) {
        try {
            return clonePublicRooms(await publicRoomsRequest);
        } catch (error) {
            if (options.failOnError) throw error;
            return [];
        }
    }

    const request = (async (): Promise<Room[]> => {
        const startedAt = performance.now();
        const cached = await readPublicRoomsCache();
        const cacheMs = Math.round(performance.now() - startedAt);
        if (cached.rooms !== null) {
            if (process.env.ROOM_CACHE_LOGS === "1") {
                serverLog("SERVER", "public rooms cache", {
                    status: "hit",
                    cache_ms: cacheMs,
                    count: cached.rooms.length,
                });
            }
            return addPublicRoomUsernames(cached.rooms);
        }

        const dbStartedAt = performance.now();
        const supabase = await createAdminClient();
        const { data, error } = await supabase.rpc(
            "get_ei_typebomb_public_rooms",
        );
        const dbMs = Math.round(performance.now() - dbStartedAt);

        if (error) {
            serverError(
                "failed to fetch public rooms",
                error,
                "DB",
                "room.public_feed",
            );
            // ISR must not cache a temporary Supabase outage as an empty feed.
            throw new Error("Failed to fetch public room feed from Supabase");
        }

        const rows = Array.isArray(data)
            ? (data as unknown as PublicRoomRpcRow[])
            : [];
        const rooms: Room[] = rows.map((row) => ({
            id: row.id,
            title: row.title ?? undefined,
            explanation: row.explanation ?? undefined,
            maxPlayers: row.max_players ?? 2,
            bombCount: row.bomb_count ?? null,
            gameDuration: row.game_duration ?? 20,
            createdAt: row.created_at ?? undefined,
            updatedAt: row.updated_at ?? undefined,
            items: [],
            itemCount: Number(row.item_count ?? 0),
            link: row.link ?? undefined,
            visibility: "public",
        }));

        const statsByRoomId = new Map<string, RoomRecommendationStats>(
            rows.map((row) => [
                row.id,
                {
                    playCount: Number(row.play_count ?? 0),
                    recentPlayCount: Number(row.recent_play_count ?? 0),
                    saveCount: Number(row.save_count ?? 0),
                },
            ]),
        );

        const rankedRooms = rankPublicRooms(rooms, statsByRoomId);
        if (cached.generation !== null) {
            after(() => writePublicRoomsCache(rankedRooms, cached.generation));
        }

        if (process.env.ROOM_CACHE_LOGS === "1") {
            serverLog("SERVER", "public rooms cache", {
                status: cached.status,
                cache_ms: cacheMs,
                db_ms: dbMs,
                count: rankedRooms.length,
            });
        }

        return addPublicRoomUsernames(rankedRooms);
    })();

    publicRoomsRequest = request;

    try {
        return clonePublicRooms(await request);
    } catch (error) {
        if (options.failOnError) throw error;
        return [];
    } finally {
        if (publicRoomsRequest === request) {
            publicRoomsRequest = null;
        }
    }
};

export const getRoomSummaryFromId = async (id: string) => {
    if (!isUUID(id, 4)) return null;

    const supabase = await createAdminClient();
    const [{ data, error }, userId] = await Promise.all([
        supabase
            .from("rooms")
            .select(
                `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, ${ROOM_ITEMS_SELECT}, link, game_duration, visibility, edit_version`,
            )
            .eq("id", id)
            .maybeSingle(),
        getUser(),
    ]);

    if (error) {
        serverError(
            "failed to fetch room summary",
            error,
            "DB",
            "room.summary",
        );
        return null;
    }
    if (!data) return null;

    const isOwner = userId !== null && data.user_id === userId;
    const authorized =
        isOwner ||
        data.visibility !== "private" ||
        (await isPrivateRoomRevisionAuthorized(id, data.edit_version));
    if (!authorized) return null;

    const items = Array.isArray(data.items) ? (data.items as Item[]) : [];

    const room: Room = {
        id: data.id,
        title: data.title,
        explanation: data.explanation,
        maxPlayers: data.max_players,
        bombCount: data.bomb_count ?? null,
        disabledFormats: orderedDisabledFormats(data.disabled_formats),
        gameDuration: data.game_duration ?? 20,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        items,
        itemCount: items.length,
        link: data.link,
        visibility: data.visibility,
    };

    return {
        room,
        itemCount: items.length,
        isOwner,
    };
};

export const getRoomPlayInfoFromId = async (id: string) => {
    if (!isUUID(id, 4)) return null;

    const supabase = await createAdminClient();
    const [{ data, error }, userId] = await Promise.all([
        supabase
            .from("rooms")
            .select(
                `id, title, user_id, explanation, visibility, edit_version, ${ROOM_ITEMS_SELECT}, link`,
            )
            .eq("id", id)
            .maybeSingle(),
        getUser(),
    ]);

    if (error) {
        serverError(
            "failed to fetch room play info",
            error,
            "DB",
            "room.play_info",
        );
        return null;
    }
    if (!data) {
        return {
            exists: false,
            requiresPassword: false,
            authorized: false,
        };
    }

    const isPrivate = data.visibility === "private";
    const isOwner = userId !== null && data.user_id === userId;
    const authorized =
        isOwner ||
        !isPrivate ||
        (await isPrivateRoomRevisionAuthorized(id, data.edit_version));
    const requiresPassword =
        isPrivate &&
        !authorized &&
        (await readRoomAccess(id))?.has_password === true;
    if (!authorized && !requiresPassword) return null;
    const canViewDetails = authorized;

    return {
        exists: true,
        requiresPassword,
        authorized,
        title: canViewDetails ? data.title : undefined,
        explanation: canViewDetails ? data.explanation : undefined,
        visibility: data.visibility,
        link: data.link,
        itemCount: canViewDetails
            ? Array.isArray(data.items)
                ? data.items.length
                : 0
            : 0,
    };
};

export const getRoomMetadataFromId = async (id: string) => {
    if (!isUUID(id, 4)) return null;

    const supabase = await createAdminClient();
    const [{ data, error }, userId] = await Promise.all([
        supabase
            .from("rooms")
            .select("title, explanation, visibility, user_id, edit_version")
            .eq("id", id)
            .maybeSingle(),
        getUser(),
    ]);

    if (error) {
        serverError(
            "failed to fetch room metadata",
            error,
            "DB",
            "room.metadata",
        );
        return null;
    }
    if (!data) return null;

    const isOwner = userId !== null && data.user_id === userId;
    const canViewDetails =
        data.visibility !== "private" ||
        isOwner ||
        (await isPrivateRoomRevisionAuthorized(id, data.edit_version));

    if (!canViewDetails && !(await readRoomAccess(id))?.has_password)
        return null;

    return {
        // Never send private room details to an unauthenticated browser,
        // including through Next.js-generated page and social metadata.
        title: canViewDetails ? data.title : null,
        explanation: canViewDetails ? data.explanation : null,
        visibility: data.visibility,
    };
};

// Metadata and editor page share one authenticated room read per request.
export const getRoomForEditFromLink = cache(async (link: string) => {
    const userId = await getUser();
    if (!userId) redirect(getSignInUrl());
    if (!link) return null;

    const supabase = await createAdminClient();
    const fields = `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, edit_version, ${ROOM_ITEMS_SELECT}, link, game_duration, visibility`;
    // Only the current link opens an editor. A UUID-shaped link is still a
    // link, never a fallback to the room's internal ID.
    const { data, error } = await supabase
        .from("rooms")
        .select(fields)
        .eq("link", link)
        .eq("user_id", userId)
        .maybeSingle();
    if (error) {
        serverError(
            "failed to fetch room for edit",
            error,
            "DB",
            "room.edit_data",
        );
        return null;
    }
    if (!data) return null;

    const access =
        data.visibility === "private" ? await readRoomAccess(data.id) : null;
    if (data.visibility === "private" && !access) return null;
    serverLog("DB", "room fetched");
    return {
        id: data.id,
        title: data.title,
        userId: data.user_id,
        explanation: data.explanation,
        maxPlayers: data.max_players,
        bombCount: data.bomb_count ?? null,
        disabledFormats: orderedDisabledFormats(data.disabled_formats),
        gameDuration: data.game_duration ?? 20,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        editVersion: data.edit_version,
        items: data.items,
        itemCount: Array.isArray(data.items) ? data.items.length : 0,
        link: data.link,
        visibility: data.visibility,
        hasPassword: access?.has_password ?? false,
    } as Room;
});

export const getRoomFromId = async (id: string) => {
    const supabase = await createAdminClient();

    const [{ data, error }, userId] = await Promise.all([
        supabase
            .from("rooms")
            .select(
                `id, title, user_id, explanation, max_players, bomb_count, disabled_formats, created_at, updated_at, edit_version, ${ROOM_ITEMS_SELECT}, link, game_duration, visibility`,
            )
            .eq("id", id)
            .maybeSingle(),
        getUser(),
    ]);

    if (!userId) redirect(getSignInUrl());

    if (error) {
        serverError("failed to fetch room", error, "DB", "room.by_id");
        return null;
    }

    if (!data || data.user_id !== userId) {
        serverLog("AUTH", "room access denied");
        return null;
    }

    const access =
        data.visibility === "private" ? await readRoomAccess(data.id) : null;
    if (data.visibility === "private" && !access) return null;
    serverLog("DB", "room fetched");
    return {
        id: data.id,
        title: data.title,
        userId: data.user_id,
        explanation: data.explanation,
        maxPlayers: data.max_players,
        bombCount: data.bomb_count ?? null,
        disabledFormats: orderedDisabledFormats(data.disabled_formats),
        gameDuration: data.game_duration ?? 20,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        editVersion: data.edit_version,
        items: data.items,
        itemCount: Array.isArray(data.items) ? data.items.length : 0,
        link: data.link,
        visibility: data.visibility,
        hasPassword: access?.has_password ?? false,
    } as Room;
};

export const getMyRooms = async () => {
    const userId = await getUser();
    if (!userId) return null;

    const rooms = await getOwnedRoomsForUser(userId);
    return rooms ? { userId, rooms } : null;
};
