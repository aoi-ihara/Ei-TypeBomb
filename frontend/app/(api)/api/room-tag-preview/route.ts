import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/db/server";
import { getTagCreationPrompt } from "@/lib/room/tag-creation-prompt";
import { canAccessBeta, isBetaEnvironment } from "@/lib/beta-access";
import {
    createRoomTagRequest,
    parseRoomTagScores,
    roomTagInputSchema,
    roomTagContentSchema,
    roomTagMasterSchema,
} from "@/lib/room/room-tag-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const maxBodyBytes = 1024;
const maxJevRequestBytes = 96 * 1024;
const cooldownMs = 5_000;
const maxTrackedUsers = 1024;
const pendingUsers = new Set<string>();
const lastRequest = new Map<string, number>();

const fail = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers });

export async function POST(request: Request) {
    if (!isBetaEnvironment()) return fail("利用できません。", 404);

    const userId = await getUser();
    if (!userId) return fail("サインインしてください。", 401);
    if (!(await canAccessBeta(userId))) return fail("利用できません。", 403);

    const apiKey = process.env.JEV_API_KEY;
    if (!apiKey) return fail("Jev APIが設定されていません。", 503);

    const now = Date.now();
    for (const [id, timestamp] of lastRequest) {
        if (now - timestamp >= cooldownMs) lastRequest.delete(id);
    }
    if (pendingUsers.has(userId) || lastRequest.has(userId)) {
        return fail("少し時間をおいて再試行してください。", 429);
    }
    if (pendingUsers.size >= maxTrackedUsers || lastRequest.size >= maxTrackedUsers) {
        return fail("少し時間をおいて再試行してください。", 429);
    }

    pendingUsers.add(userId);
    try {
        if (Number(request.headers.get("content-length")) > maxBodyBytes) {
            return fail("解析するデータが大きすぎます。", 413);
        }

        let input: unknown;
        try {
            const body = await request.text();
            if (Buffer.byteLength(body, "utf8") > maxBodyBytes) {
                return fail("解析するデータが大きすぎます。", 413);
            }
            input = JSON.parse(body);
        } catch {
            return fail("入力データが不正です。", 400);
        }

        const parsed = roomTagInputSchema.safeParse(input);
        if (!parsed.success) return fail("入力データが不正です。", 400);

        // Never trust client-provided content or visibility. Read only public
        // rooms from the database, bypassing the shared room-page cache.
        const supabase = await createAdminClient();
        const { data: room, error: roomError } = await supabase
            .from("ei_typebomb_rooms")
            .select("title,explanation,items,visibility")
            .eq("id", parsed.data.roomId)
            .eq("visibility", "public")
            .maybeSingle();

        if (roomError) return fail("ルームの取得に失敗しました。", 503);
        // Use the same response for missing, unlisted and private rooms.
        if (!room || room.visibility !== "public") {
            return fail("公開ルームのみ解析できます。", 404);
        }

        const roomContent = roomTagContentSchema.safeParse({
            title: room.title ?? "",
            explanation: room.explanation ?? "",
            words: room.items ?? [],
        });
        if (!roomContent.success) return fail("ルームの単語データが不正です。", 422);

        lastRequest.set(userId, Date.now());
        const [masterResult, instructions] = await Promise.all([
            supabase.from("ei_typebomb_tags").select("category,tags").order("category"),
            getTagCreationPrompt(),
        ]);
        if (masterResult.error) return fail("タグ一覧の取得に失敗しました。", 503);
        const master = roomTagMasterSchema.safeParse(masterResult.data);
        if (!master.success || !master.data.some(category => category.tags.length)) {
            return fail("タグ一覧が設定されていません。", 503);
        }

        const { request: jevRequest, entries } = createRoomTagRequest(
            roomContent.data, master.data, instructions,
        );
        const body = JSON.stringify(jevRequest);
        if (Buffer.byteLength(body, "utf8") > maxJevRequestBytes) {
            return fail("解析するデータが大きすぎます。", 413);
        }

        const response = await fetch("https://api.typesafe.ai/v1/systemone", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            body,
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(25_000),
        });

        if (!response.ok) {
            console.warn("Jev room tag preview failed", response.status);
            return fail("タグの解析に失敗しました。", 502);
        }

        const tags = parseRoomTagScores(await response.json(), entries);
        return NextResponse.json({ tags }, { headers });
    } catch {
        return fail("タグの解析に失敗しました。", 502);
    } finally {
        pendingUsers.delete(userId);
    }
}
