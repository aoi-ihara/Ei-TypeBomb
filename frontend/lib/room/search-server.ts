import { NextResponse } from "next/server";
import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/db/server";
import { getRoomSearchPrompts } from "@/lib/room/search-prompts";
import { createRoomKeywordScorer } from "@/lib/room/exam-search";
import {
    createSearchRequest,
    parseRoomTagScores,
    matchScore,
    rankRoomMatches,
    roomTagScoresSchema,
    roomTagMasterSchema,
} from "@/lib/room/search";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
export const MAX_ROOM_SEARCH_BODY_BYTES = 1024;
const maxJevRequestBytes = 96 * 1024;
const cooldownMs = 5_000;
const maxTrackedUsers = 1024;
const pendingUsers = new Set<string>();
const lastRequest = new Map<string, number>();

const fail = (error: string, status: number) =>
    NextResponse.json({ error }, { status, headers });

function keywordFallback(retryAfter?: number) {
    return NextResponse.json({ mode: "keyword", retryAfter }, { headers });
}

type FailureCode =
    | "USAGE_CHECK_FAILED"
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
        if (cause.message === "Invalid room search prompts")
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

type RoomSearchIdentity =
    | { userId: string; ipHash: null }
    | { userId: null; ipHash: string };

/** Server-only: callers must supply an identity from verified authentication or
 * the web route's trusted anonymous IP. Never accept identity from tool arguments. */
export async function searchPublicRooms(query: string, { userId, ipHash }: RoomSearchIdentity) {
    const requester = userId ?? ipHash;
    if (!requester) return keywordFallback();
    if (!query.trim()) return fail("検索ワードを入力してください。", 400);
    if (Buffer.byteLength(JSON.stringify({ query }), "utf8") > MAX_ROOM_SEARCH_BODY_BYTES) {
        return fail("解析するデータが大きすぎます。", 413);
    }

    const requestId = randomUUID();
    const startedAt = Date.now();
    const diagnosticFail = (
        code: FailureCode,
        error: string,
        status: number,
        cause?: unknown,
        upstreamStatus?: number,
    ) => {
        console.warn("[room-search]", {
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
    if (pendingUsers.has(requester) || lastRequest.has(requester)) {
        return keywordFallback(5);
    }
    if (
        pendingUsers.size >= maxTrackedUsers ||
        lastRequest.size >= maxTrackedUsers
    ) {
        return keywordFallback(5);
    }

    pendingUsers.add(requester);
    let stage: FailureCode = "ROOM_FETCH_FAILED";
    let jevTimeout: AbortSignal | undefined;
    try {
        const supabase = await createAdminClient();
        lastRequest.set(requester, Date.now());
        stage = "TAG_MASTER_FETCH_FAILED";
        const [masterResult, promptResult] = await Promise.allSettled([
            supabase
                .from("tags")
                .select("category,tags,question_template,weight")
                .order("category"),
            getRoomSearchPrompts(),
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
        const { request: jevRequest, entries } = createSearchRequest(
            query.trim(),
            master.data,
            promptResult.value,
        );
        const body = JSON.stringify(jevRequest);
        if (Buffer.byteLength(body, "utf8") > maxJevRequestBytes) {
            return fail("解析するデータが大きすぎます。", 413);
        }

        stage = "USAGE_CHECK_FAILED";
        const quota = await supabase.rpc("reserve_room_search", {
            p_user_id: userId ?? null,
            p_ip_hash: ipHash,
        });
        if (quota.error || !Number.isInteger(quota.data)) {
            return keywordFallback();
        }
        if (quota.data > 0) return keywordFallback(quota.data);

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

        if (response.status === 429) return keywordFallback();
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
        stage = "ROOM_FETCH_FAILED";
        const weights = Object.fromEntries(master.data.map(({ category, weight }) => [category, weight]));
        const keywordScore = createRoomKeywordScorer(query);
        const matches: Parameters<typeof rankRoomMatches>[0] = [];
        const pageSize = 500;
        type PublicRoomSearchRow = {
            id: string;
            tags: unknown;
            title: string | null;
            link: string | null;
            explanation: string | null;
        };
        // Isolate the Supabase query from the loop-carried cursor. The
        // explicit function return type prevents recursive inference.
        const fetchPage = async (cursor: string | null): Promise<PublicRoomSearchRow[]> => {
            const page = supabase.from("rooms")
                .select("id,tags,title,link,explanation").eq("visibility", "public").order("id").limit(pageSize);
            const result = await (cursor === null ? page : page.gt("id", cursor));
            if (result.error) throw result.error;
            if (!result.data) throw new Error("Missing public room search rows");
            return result.data;
        };
        let lastId: string | null = null;
        for (;;) {
            const data: PublicRoomSearchRow[] = await fetchPage(lastId);
            for (const room of data) {
                const scores = roomTagScoresSchema.safeParse(room.tags);
                const keywordMatch = keywordScore(room);
                matches.push({
                    id: room.id,
                    semantic: matchScore(tags, scores.success ? scores.data : {}, weights),
                    ...keywordMatch,
                });
            }
            if (data.length < pageSize) break;
            lastId = data[data.length - 1].id;
        }
        return NextResponse.json({ ids: rankRoomMatches(matches) }, { headers });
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
        pendingUsers.delete(requester);
    }
}
