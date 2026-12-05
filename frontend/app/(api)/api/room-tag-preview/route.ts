import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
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

type FailureCode =
    | "ROOM_FETCH_FAILED"
    | "TAG_MASTER_FETCH_FAILED"
    | "TAG_MASTER_INVALID"
    | "PROMPT_FETCH_FAILED"
    | "JEV_NOT_CONFIGURED"
    | "JEV_REQUEST_BUILD_FAILED"
    | "JEV_REQUEST_FAILED"
    | "JEV_RESPONSE_INVALID"
    | "JEV_TIMEOUT";

function safeErrorDetails(cause: unknown) {
    // Never log raw messages, stacks, URLs, bodies, Zod issues, or credentials.
    const details: { kind: string; reason?: string; upstreamStatus?: number } =
        {
            kind: "unknown",
        };
    if (cause instanceof Error) {
        const names = [
            "Error",
            "TypeError",
            "SyntaxError",
            "ZodError",
            "TimeoutError",
            "AbortError",
            "PostHogFetchHttpError",
            "PostHogFetchNetworkError",
        ];
        details.kind = names.includes(cause.name) ? cause.name : "Error";
        if (cause.message === "Missing PostHog prompt credentials")
            details.reason = "missing_prompt_credentials";
        if (cause.message === "Invalid tag creation prompt")
            details.reason = "invalid_managed_prompt";
        if (cause.message === "Unexpected Jev answer count")
            details.reason = "unexpected_answer_count";
        if (cause.message === "Missing Jev answer")
            details.reason = "missing_answer";
    }
    if (typeof cause === "object" && cause !== null && "status" in cause) {
        const status = cause.status;
        if (
            typeof status === "number" &&
            Number.isInteger(status) &&
            status >= 100 &&
            status <= 599
        ) {
            details.upstreamStatus = status;
        }
    }
    return details;
}

export async function POST(request: Request) {
    if (!isBetaEnvironment()) return fail("利用できません。", 404);

    const userId = await getUser();
    if (!userId) return fail("サインインしてください。", 401);
    if (!(await canAccessBeta(userId))) return fail("利用できません。", 403);

    const requestId = randomUUID();
    const startedAt = Date.now();
    const diagnosticFail = (
        code: FailureCode,
        error: string,
        status: number,
        cause?: unknown,
        upstreamStatus?: number,
    ) => {
        console.warn("[room-tag-preview]", {
            requestId,
            code,
            status,
            elapsedMs: Date.now() - startedAt,
            ...safeErrorDetails(cause),
            ...(upstreamStatus === undefined ? {} : { upstreamStatus }),
        });
        return NextResponse.json(
            { error, code, requestId },
            { status, headers },
        );
    };

    const apiKey = process.env.JEV_API_KEY;
    if (!apiKey)
        return diagnosticFail(
            "JEV_NOT_CONFIGURED",
            "Jev APIが設定されていません。",
            503,
        );

    const now = Date.now();
    for (const [id, timestamp] of lastRequest) {
        if (now - timestamp >= cooldownMs) lastRequest.delete(id);
    }
    if (pendingUsers.has(userId) || lastRequest.has(userId)) {
        return fail("少し時間をおいて再試行してください。", 429);
    }
    if (
        pendingUsers.size >= maxTrackedUsers ||
        lastRequest.size >= maxTrackedUsers
    ) {
        return fail("少し時間をおいて再試行してください。", 429);
    }

    pendingUsers.add(userId);
    let stage: FailureCode = "ROOM_FETCH_FAILED";
    let jevTimeout: AbortSignal | undefined;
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

        if (roomError)
            return diagnosticFail(
                "ROOM_FETCH_FAILED",
                "ルームの取得に失敗しました。",
                503,
                roomError,
            );
        // Use the same response for missing, unlisted and private rooms.
        if (!room || room.visibility !== "public") {
            return fail("公開ルームのみ解析できます。", 404);
        }

        const roomContent = roomTagContentSchema.safeParse({
            title: room.title ?? "",
            explanation: room.explanation ?? "",
            items: room.items ?? [],
        });
        if (!roomContent.success)
            return fail("ルームの単語データが不正です。", 422);

        lastRequest.set(userId, Date.now());
        stage = "TAG_MASTER_FETCH_FAILED";
        const [masterResult, promptResult] = await Promise.allSettled([
            supabase
                .from("ei_typebomb_tags")
                .select("category,tags")
                .order("category"),
            getTagCreationPrompt(),
        ]);
        if (masterResult.status === "rejected") {
            return diagnosticFail(
                "TAG_MASTER_FETCH_FAILED",
                "タグ一覧の取得に失敗しました。",
                503,
                masterResult.reason,
            );
        }
        if (masterResult.value.error) {
            return diagnosticFail(
                "TAG_MASTER_FETCH_FAILED",
                "タグ一覧の取得に失敗しました。",
                503,
                masterResult.value.error,
            );
        }
        const master = roomTagMasterSchema.safeParse(masterResult.value.data);
        if (
            !master.success ||
            !master.data.some((category) => category.tags.length)
        ) {
            return diagnosticFail(
                "TAG_MASTER_INVALID",
                "タグ一覧が設定されていません。",
                503,
            );
        }
        if (promptResult.status === "rejected") {
            return diagnosticFail(
                "PROMPT_FETCH_FAILED",
                "タグ解析用プロンプトの取得に失敗しました。",
                502,
                promptResult.reason,
            );
        }

        stage = "JEV_REQUEST_BUILD_FAILED";
        const { request: jevRequest, entries } = createRoomTagRequest(
            roomContent.data,
            master.data,
            promptResult.value,
        );
        const body = JSON.stringify(jevRequest);
        if (Buffer.byteLength(body, "utf8") > maxJevRequestBytes) {
            return fail("解析するデータが大きすぎます。", 413);
        }

        stage = "JEV_REQUEST_FAILED";
        jevTimeout = AbortSignal.timeout(25_000);
        const response = await fetch("https://api.typesafe.ai/v1/systemone", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            body,
            cache: "no-store",
            redirect: "error",
            signal: jevTimeout,
        });

        if (!response.ok) {
            return diagnosticFail(
                "JEV_REQUEST_FAILED",
                "Jev APIへのリクエストに失敗しました。",
                502,
                undefined,
                response.status,
            );
        }

        stage = "JEV_RESPONSE_INVALID";
        const tags = parseRoomTagScores(await response.json(), entries);
        return NextResponse.json({ tags }, { headers });
    } catch (cause) {
        if (
            jevTimeout?.aborted &&
            (stage === "JEV_REQUEST_FAILED" || stage === "JEV_RESPONSE_INVALID")
        ) {
            return diagnosticFail(
                "JEV_TIMEOUT",
                "Jev APIの応答がタイムアウトしました。",
                504,
                cause,
            );
        }
        const status =
            stage === "ROOM_FETCH_FAILED" || stage === "TAG_MASTER_FETCH_FAILED"
                ? 503
                : 502;
        return diagnosticFail(
            stage,
            "タグの解析に失敗しました。",
            status,
            cause,
        );
    } finally {
        pendingUsers.delete(userId);
    }
}
