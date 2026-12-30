import { serverError } from "@/lib/server-console";
import { NextRequest, NextResponse } from "next/server";
import isUUID from "validator/es/lib/isUUID";
import { getUser } from "@/lib/auth/session";
import { updateRoomFromId } from "@/lib/room/update";
import type { Room } from "@/type";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const error = (message: string, status: number) =>
    NextResponse.json({ status: "error", message }, { status, headers });

// Do not render the editor route as part of a rename response. The existing
// authenticated ID/version-based mutation still performs ownership checks,
// validation, cache invalidation and the atomic write_room RPC.
export async function POST(request: NextRequest) {
    const origin = request.headers.get("origin");
    const contentType = request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim();
    // Next can build nextUrl using its listen address instead of the browser's Host.
    const host = request.headers.get("host");
    const expectedOrigin = host
        ? `${request.nextUrl.protocol}//${host}`
        : request.nextUrl.origin;
    if (
        !origin ||
        origin !== expectedOrigin ||
        contentType !== "application/json"
    ) {
        return error("不正なリクエストです。", 403);
    }
    if (!(await getUser())) return error("再度サインインしてください。", 401);

    let body: { room?: Room; expectedEditVersion?: number };
    try {
        body = await request.json();
    } catch {
        return error("不正なリクエストです。", 400);
    }
    if (
        !body ||
        typeof body.room !== "object" ||
        !body.room ||
        typeof body.room.id !== "string" ||
        !isUUID(body.room.id, 4) ||
        typeof body.expectedEditVersion !== "number" ||
        !Number.isSafeInteger(body.expectedEditVersion) ||
        body.expectedEditVersion < 0
    ) {
        return error("不正なリクエストです。", 400);
    }
    try {
        const result = await updateRoomFromId(
            body.room,
            body.expectedEditVersion,
        );
        return NextResponse.json(result, { headers });
    } catch (cause) {
        serverError(
            "Failed to update room request",
            cause,
            "REQ",
            "room.update_request",
        );
        return error(
            "セットを保存できませんでした。もう一度お試しください。",
            500,
        );
    }
}
