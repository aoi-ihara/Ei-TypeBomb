"use server";
import { serverError } from "@/lib/server-console";
import {
    isDisabledFormats,
    orderedDisabledFormats,
} from "../../../backend/shared/study-formats";
import { prepareRoomUpdate } from "./prepare-update";
import { revalidateRoomContent } from "./revalidate";
import { invalidatePublicRooms } from "./get";
import {
    blockRoomDataCache,
    invalidateRoomDataCache,
    releaseRoomDataCache,
} from "./room-data-cache";
import { validRoomUpdate } from "./partial-update";
import { getSignInUrl } from "@/lib/auth/sign-in-url";

import { createAdminClient } from "../db/server";
import { getUser } from "../auth/session";
import { redirect } from "next/navigation";
import type { Room } from "@/type";
import { hashPassword } from "../auth/hash";
import { getPostHogClient } from "@/lib/posthog-server";
import {
    validateExplanation,
    validateGameDuration,
    validateLink,
    validateMaxPlayers,
    validatePassword,
    validateTitle,
    validateItems,
} from "../auth/validator";

export type RoomUpdateResult =
    | { status: "saved"; editVersion: number }
    | { status: "conflict" }
    | { status: "error"; message: string; field?: "link" };

export const updateRoomFromId = async (
    room: Room,
    expectedEditVersion: number,
): Promise<RoomUpdateResult> => {
    if (!Number.isSafeInteger(expectedEditVersion) || expectedEditVersion < 0) {
        return { status: "error", message: "セットの更新番号が不正です。" };
    }
    room = validRoomUpdate(room);
    const validationErrors: string[] = [];
    const updateData: Record<string, unknown> = {};

    if (room.title !== undefined) {
        const validatorResult = validateTitle(room.title);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.title = room.title;
    }

    if (room.explanation !== undefined) {
        const validatorResult =
            room.explanation === ""
                ? null
                : validateExplanation(room.explanation);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.explanation = room.explanation;
    }

    if (room.maxPlayers !== undefined) {
        const validatorResult = validateMaxPlayers(room.maxPlayers);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.max_players = room.maxPlayers;
    }

    if (room.bombCount !== undefined) {
        if (
            room.bombCount !== null &&
            (!Number.isInteger(room.bombCount) ||
                room.bombCount < 1 ||
                room.bombCount > 4 ||
                (room.maxPlayers !== undefined &&
                    room.bombCount > room.maxPlayers))
        ) {
            validationErrors.push(
                "爆弾数は1〜4個、かつ最大プレイヤー数以下で選択してください。",
            );
        } else updateData.bomb_count = room.bombCount;
    }

    if (room.disabledFormats !== undefined) {
        if (!isDisabledFormats(room.disabledFormats))
            validationErrors.push("学習形式の設定が不正です。");
        else
            updateData.disabled_formats = orderedDisabledFormats(
                room.disabledFormats,
            );
    }

    if (room.gameDuration !== undefined) {
        const validatorResult = validateGameDuration(room.gameDuration);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.game_duration = room.gameDuration;
    }

    if (room.visibility !== undefined) {
        if (!["public", "unlisted", "private"].includes(room.visibility)) {
            validationErrors.push("公開設定が正しくありません。");
        } else {
            updateData.visibility = room.visibility;
            // Keep the legacy flag synchronized for safe rollback compatibility.
            updateData.is_public = room.visibility === "public";
        }
    }

    let shouldUpdatePassword = false;
    let pendingPassword: string | null | undefined;

    if (room.visibility === "public" || room.visibility === "unlisted") {
        shouldUpdatePassword = true;
        pendingPassword = null;
    } else if (room.password !== undefined && room.password !== null) {
        const validatorResult = validatePassword(room.password);
        if (validatorResult) validationErrors.push(validatorResult);
        else {
            shouldUpdatePassword = true;
            pendingPassword = room.password;
        }
    } else if (room.password === null) {
        shouldUpdatePassword = true;
        pendingPassword = null;
    }

    if (room.items !== undefined) {
        const validatorResult = validateItems(room.items);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.items = room.items;
    }

    if (room.link !== undefined) {
        const validatorResult = validateLink(room.link);
        if (validatorResult) validationErrors.push(validatorResult);
        else updateData.link = room.link;
    }

    if (shouldUpdatePassword) updateData.password = null;

    if (validationErrors.length > 0) {
        return { status: "error", message: validationErrors.join("\n") };
    }

    if (Object.keys(updateData).length === 0) {
        return { status: "saved", editVersion: expectedEditVersion };
    }

    const userId = await getUser();
    if (!userId) redirect(getSignInUrl());

    updateData.updated_at = new Date();

    const supabase = await createAdminClient();
    const prepared = await prepareRoomUpdate(
        supabase,
        room.id,
        userId,
        room.items,
        expectedEditVersion,
    );
    if (prepared.status === "conflict") return { status: "conflict" };
    if (prepared.status === "error")
        return { status: "error", message: "セットを取得できませんでした。" };
    // Only an authenticated owner editing the current version may spend hashing
    // resources. Keep the conditional UPDATE below to fence edits during hashing.
    if (shouldUpdatePassword && typeof pendingPassword === "string") {
        const hashed = await hashPassword(pendingPassword, userId);
        if (hashed === null) {
            return {
                status: "error",
                message:
                    "パスワードの変更が混み合っています。少し待ってから再度お試しください。",
            };
        }
        updateData.password = hashed;
    }
    updateData.items = prepared.items;
    const restrictsAccess =
        updateData.visibility === "private" &&
        prepared.previousVisibility !== "private";
    let privacyFence: string | null = null;
    if (restrictsAccess) {
        try {
            privacyFence = await blockRoomDataCache(
                room.id,
                prepared.previousLink,
                room.link,
            );
        } catch {
            return {
                status: "error",
                message:
                    "セットの公開設定を安全に変更できませんでした。もう一度お試しください。",
            };
        }
    }
    const { data, error: updateError } = await supabase.rpc("write_room", {
        p_room_id: room.id,
        p_user_id: userId,
        p_expected_version: expectedEditVersion,
        p_patch: updateData,
    });

    if (restrictsAccess && (updateError || !data)) {
        // The DB update did not commit; release the temporary cache fence.
        await releaseRoomDataCache(
            privacyFence,
            room.id,
            prepared.previousLink,
            room.link,
        );
    }

    if (updateError) {
        if (updateError.code === "23505") {
            return {
                status: "error",
                field: "link",
                message: "このリンクはすでに使用されています。",
            };
        }
        if (updateError.code === "23514") {
            return {
                status: "error",
                message: "公開設定とパスワードの組み合わせが正しくありません。",
            };
        }
        serverError("Failed to update room", updateError, "DB", "room.update");
        return {
            status: "error",
            message: "セットを保存できませんでした。もう一度お試しください。",
        };
    }
    if (!data) {
        const { data: existing, error: lookupError } = await supabase
            .from("rooms")
            .select("id")
            .eq("id", room.id)
            .eq("user_id", userId)
            .maybeSingle();

        if (lookupError)
            serverError(
                "Failed to check room update conflict",
                lookupError,
                "DB",
                "room.update_lookup",
            );
        if (!lookupError && existing) return { status: "conflict" };
        return {
            status: "error",
            message: "セットが見つからないか、アクセス権限がありません。",
        };
    }

    await Promise.all([
        invalidatePublicRooms(),
        restrictsAccess
            ? releaseRoomDataCache(
                  privacyFence,
                  room.id,
                  prepared.previousLink,
                  room.link,
              )
            : invalidateRoomDataCache(
                  room.id,
                  prepared.previousLink,
                  room.link,
              ),
    ]);
    revalidateRoomContent();

    const posthog = getPostHogClient();
    posthog.capture({
        distinctId: userId,
        event: "room_updated",
        properties: {
            room_id: room.id,
            visibility: room.visibility ?? prepared.previousVisibility,
            app: "ei-typebomb",
        },
    });
    await posthog.shutdown();

    return { status: "saved", editVersion: data.edit_version };
};
