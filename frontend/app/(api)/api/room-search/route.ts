import { NextResponse } from "next/server";
import { isIP } from "node:net";
import { createHmac } from "node:crypto";
import { getUser } from "@/lib/auth/session";
import {
    MAX_ROOM_SEARCH_BODY_BYTES,
    searchPublicRooms,
} from "@/lib/room/search-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const fail = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers });

export async function POST(request: Request) {
    const userId = await getUser();
    const ip =
        request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() ??
        (process.env.NODE_ENV === "development" ? "127.0.0.1" : "");
    if (!userId && !isIP(ip))
        return NextResponse.json({ mode: "keyword" }, { headers });

    if (
        Number(request.headers.get("content-length")) >
        MAX_ROOM_SEARCH_BODY_BYTES
    ) {
        return fail("解析するデータが大きすぎます。", 413);
    }
    let input: unknown;
    try {
        const reader = request.body?.getReader();
        if (!reader) return fail("入力データが不正です。", 400);
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let size = 0;
        let body = "";
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > MAX_ROOM_SEARCH_BODY_BYTES) {
                    void reader.cancel().catch(() => {});
                    return fail("解析するデータが大きすぎます。", 413);
                }
                body += decoder.decode(value, { stream: true });
            }
            body += decoder.decode();
        } finally {
            reader.releaseLock();
        }
        input = JSON.parse(body);
    } catch {
        return fail("入力データが不正です。", 400);
    }
    if (
        typeof input !== "object" ||
        !input ||
        !("query" in input) ||
        typeof input.query !== "string" ||
        !input.query.trim()
    ) {
        return fail("検索ワードを入力してください。", 400);
    }

    if (userId) return searchPublicRooms(input.query, { userId, ipHash: null });
    const canonicalIp =
        isIP(ip) === 6 ? new URL("http://[" + ip + "]").hostname : ip;
    const ipHash = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!)
        .update("room-search:" + canonicalIp)
        .digest("hex");
    return searchPublicRooms(input.query, { userId: null, ipHash });
}
