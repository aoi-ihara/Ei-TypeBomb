import {
    DISABLABLE_FORMATS,
    isDisabledFormats,
    orderedDisabledFormats,
} from "../../../../../backend/shared/study-formats";
import { ROOM_ITEMS_SELECT } from "../../../../../backend/shared/room";
import { PostHogMCP } from "@posthog/mcp";
import { getMcpPresentation } from "@/lib/mcp/descriptions";
import {
    MAX_PROMPT_LENGTH,
    MAX_ANSWER_LENGTH,
} from "@/lib/room/item-limits.mjs";
import { getEtbUrl } from "@/lib/config/base-url";
import { getRoomPath, parseRoomPath } from "@/lib/room/urls";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { PROFILE_SETUP_PATH } from "@/lib/profile/setup-path";
import {
    authenticateMcpRequest,
    unauthorizedMcpResponse,
} from "@/lib/mcp/oauth";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { hashPassword } from "@/lib/auth/hash";
import {
    MAX_LINK_LENGTH,
    MIN_LINK_LENGTH,
    ROOM_LINK_PATTERN,
    validateExplanation,
    validateGameDuration,
    validateItems,
    validateLink,
    validateMaxPlayers,
    validatePassword,
    validateTitle,
} from "@/lib/auth/validator";
import { prepareItemReadings } from "@/lib/room/readings";
import { prepareRoomUpdate } from "@/lib/room/prepare-update";
import { invalidatePublicRooms } from "@/lib/room/get";
import {
    blockRoomDataCache,
    invalidateRoomDataCache,
    releaseRoomDataCache,
} from "@/lib/room/room-data-cache";
import { revalidateRoomContent } from "@/lib/room/revalidate";
import type { Item, Room, View } from "@/type";
import { getRoomCollectionsForUser } from "@/lib/room/list-data";
import { selectRoomsForView } from "@/lib/room/list-view";
import { applyRoomSearch } from "@/lib/room/list-search";
import { MAX_ROOM_SEARCH_BODY_BYTES } from "@/lib/room/search-limits";
import {
    mcpSearchIdentity,
    mcpTagProperties,
    parseMcpTags,
    validateMcpTagWeights,
} from "@/lib/room/mcp-tag-search";
import {
    loadMcpTagMaster,
    rankMcpPublicTags,
} from "@/lib/room/mcp-tag-search-server";
import { readSearchPage, saveSearchPage } from "@/lib/room/mcp-search-pages";
import { getSavedRoomsForUser } from "@/lib/room/list-queries";
import {
    loadMcpLearningStatuses,
    McpLearningRateLimitError,
    McpLearningRowLimitError,
} from "@/lib/mcp/learning-status-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROTOCOL_VERSION = "2025-11-25";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
    PROTOCOL_VERSION,
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
]);
const serverInfo = { name: "ei-typebomb", version: "1.0.0" };
const projectToken = process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
const analytics = projectToken
    ? new PostHogMCP(projectToken, {
          host:
              process.env.NEXT_PUBLIC_ETB_API_POSTHOG_URL ||
              "https://us.i.posthog.com",
          serverBuild: process.env.VERCEL_GIT_COMMIT_SHA,
          requestTimeout: 2000,
          fetchRetryCount: 0,
          disableGeoip: true,
          captureModel: false,
          enableConversationId: false,
      })
    : null;

async function flushAnalytics() {
    await analytics
        ?.flush()
        .catch(() => console.warn("MCP analytics flush failed"));
}

const MAX_BODY_BYTES = 32 * 1024;
const ROOM_FIELDS = [
    "id",
    "link",
    "title",
    "explanation",
    "max_players",
    "bomb_count",
    "disabled_formats",
    "game_duration",
    "visibility",
    "created_at",
    "updated_at",
    "edit_version",
] as const;
const ROOM_READ_FIELDS = `${ROOM_FIELDS.join(", ")}, ${ROOM_ITEMS_SELECT}`;

type JsonRpcId = string | number;
type JsonRecord = Record<string, unknown>;

type ToolResult = {
    content: Array<{ type: "text"; text: string }>;
    structuredContent?: JsonRecord;
    isError?: boolean;
    // Internal telemetry only: never exposed in the MCP response.
    errorCode?: string;
    reportToErrorTracking?: boolean;
};

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonRpc(
    id: JsonRpcId,
    result: unknown,
    protocolVersion = PROTOCOL_VERSION,
) {
    return NextResponse.json(
        { jsonrpc: "2.0", id, result },
        {
            headers: {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers":
                    "Mcp-Protocol-Version, WWW-Authenticate",
                "Cache-Control": "no-store",
                "Mcp-Protocol-Version": protocolVersion,
            },
        },
    );
}

function jsonRpcError(
    id: JsonRpcId | null,
    code: number,
    message: string,
    status = 200,
) {
    return NextResponse.json(
        { jsonrpc: "2.0", id, error: { code, message } },
        {
            status,
            headers: {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "WWW-Authenticate",
                "Cache-Control": "no-store",
            },
        },
    );
}

function toolResult(value: JsonRecord): ToolResult {
    return {
        content: [{ type: "text", text: JSON.stringify(value) }],
        structuredContent: value,
    };
}

function toolError(
    message: string,
    errorCode = "VALIDATION_ERROR",
    reportToErrorTracking = false,
): ToolResult {
    return {
        content: [{ type: "text", text: message }],
        isError: true,
        errorCode,
        reportToErrorTracking,
    };
}

// A tool's expected failure is still an MCP error, but not a server exception.
// Keep internal telemetry fields out of structured MCP responses.
function publicToolResult(result: ToolResult): ToolResult {
    return {
        content: result.content,
        ...(result.structuredContent
            ? { structuredContent: result.structuredContent }
            : {}),
        ...(result.isError ? { isError: true } : {}),
    };
}

function normalizeRoomIdentifier(value: string) {
    const identifier = value.trim();
    if (!identifier) return null;
    if (
        !identifier.startsWith("@") &&
        !/^https?:\/\//i.test(identifier) &&
        !identifier.startsWith("/")
    ) {
        return { link: identifier, username: null };
    }
    try {
        const url = new URL(
            identifier.startsWith("@") ? "/" + identifier : identifier,
            getEtbUrl("/"),
        );
        const canonical = new URL(getEtbUrl("/"));
        if (url.origin !== canonical.origin || url.username || url.password) {
            return null;
        }
        const room = parseRoomPath(url.pathname);
        return room && !room.subroute ? room : null;
    } catch {
        return null;
    }
}

const itemSchema = {
    type: "object",
    properties: {
        id: { type: "string" },
        type: { const: "typed_recall" },
        prompt: { type: "string", maxLength: MAX_PROMPT_LENGTH },
        answer: { type: "string", maxLength: MAX_ANSWER_LENGTH },
    },
    required: ["id", "type", "prompt", "answer"],
    additionalProperties: false,
};

const roomProperties = {
    title: { type: "string", description: "セット名（64文字以内）" },
    explanation: { type: "string", description: "セットの説明（512文字以内）" },
    visibility: {
        type: "string",
        enum: ["public", "unlisted", "private"],
        description:
            "公開設定。privateはパスワードなしでも設定可能。publicとunlistedではパスワードを削除します。",
    },
    max_players: { type: "integer", minimum: 2, maximum: 16 },
    bomb_count: { type: "integer", minimum: 1, maximum: 4 },
    disabled_formats: {
        type: "array",
        items: { type: "string", enum: DISABLABLE_FORMATS },
        uniqueItems: true,
        description:
            "無効にする学習形式。カードは常に有効。空配列ですべて有効。",
    },
    game_duration: { type: "integer", minimum: 1, maximum: 2147473 },
    password: {
        type: ["string", "null"],
        minLength: 8,
        maxLength: 64,
        description:
            "非公開セットの任意のパスワード（8〜64文字）。省略またはnullでパスワードなし。公開・限定公開では使用しません。",
    },
    link: {
        type: "string",
        minLength: MIN_LINK_LENGTH,
        maxLength: MAX_LINK_LENGTH,
        pattern: ROOM_LINK_PATTERN,
        description:
            "3〜64文字の半角英小文字・数字・ピリオド・アンダースコア・ハイフン。先頭と末尾は英小文字または数字。予約語は使用不可。",
    },
    items: {
        type: "array",
        maxItems: 512,
        items: itemSchema,
        description: "セットに登録する問題",
    },
};

const learningStatusProperty = {
    type: "boolean",
    default: false,
    description:
        "trueの場合のみ、認証ユーザー本人の学習状況（予測保持率・現在/3時間後/24時間後の定着数）を返します。",
};

const listSetsTool = {
    name: "list_sets",
    description:
        "おすすめ・自分のセット・保存済みセットを一覧取得・検索します。view省略時は自分のセット。おすすめは公開セットのみ、保存済みは公開・限定公開および自分の非公開セットのみ返します。",
    inputSchema: {
        type: "object",
        properties: {
            include_learning_status: learningStatusProperty,
            view: {
                type: "string",
                enum: ["recommended", "mine", "saved"],
                description:
                    "recommended=おすすめ、mine=自分のセット、saved=保存済み。省略時はmine。",
            },
            query: {
                type: "string",
                description:
                    "純粋なキーワード検索。公開教材を探す場合はviewをrecommendedに指定。tagsとの併用も可能。空欄かつ有効なtagsなしは一覧取得。",
            },
            tags: {
                type: "object",
                properties: {},
                additionalProperties: false,
                description:
                    "公開セット（recommended）用のタグ重み。0.0〜1.0の0.1刻み。0と未指定は無視。合計は1でなくてよい。キーはスキーマに掲載された表記をそのまま指定。",
            },
            search_token: {
                type: "string",
                description:
                    "検索の続きでは同じquery・tags・viewとnext_offset、および前回のsearch_tokenを指定。5分間有効。",
            },
            limit: {
                type: "integer",
                minimum: 1,
                maximum: 100,
                description: "1回に返す件数（省略時50、最大100）",
            },
            offset: {
                type: "integer",
                minimum: 0,
                description: "先頭からスキップする件数（省略時0）",
            },
        },
        additionalProperties: false,
    },
};

const tools = [
    listSetsTool,
    {
        name: "create_set",
        description:
            "認証中のユーザーのEi-TypeBombセットを作成します。公開設定の省略時は非公開です。非公開はパスワードなし（セットの作成者のみ）またはパスワード付きにできます。作成後はEi-TypeBombで通常どおり利用できます。",
        inputSchema: {
            type: "object",
            properties: {
                ...roomProperties,
                visibility: {
                    ...roomProperties.visibility,
                    default: "private",
                },
            },
            additionalProperties: false,
        },
    },
    {
        name: "get_set",
        description:
            "認証中のユーザーが所有するセットの設定を取得します。セットIDまたはリンクを指定できます。",
        inputSchema: {
            type: "object",
            properties: {
                include_learning_status: learningStatusProperty,
                set_identifier: {
                    type: "string",
                    description: "セットIDまたは共有リンク",
                },
            },
            required: ["set_identifier"],
            additionalProperties: false,
        },
    },
    {
        name: "update_set",
        description:
            "認証中のユーザーが所有するセットの設定を更新します。指定した項目だけを変更します。非公開はパスワードなしでも設定可能です。",
        inputSchema: {
            type: "object",
            properties: {
                set_id: { type: "string", description: "変更するセットのID" },
                expected_edit_version: { type: "integer", minimum: 0 },
                ...roomProperties,
                password: {
                    ...roomProperties.password,
                    description:
                        "非公開セットのパスワード。省略で維持、nullで削除、8〜64文字の文字列で設定・変更。公開・限定公開への変更時は自動的に削除します。",
                },
            },
            required: ["set_id"],
            additionalProperties: false,
        },
    },
];

// Deterministic fallback for the custom dispatcher (instrument().intentFallback equivalent).
// Never include room content, identifiers, passwords, or other raw arguments.
function inferToolIntent(name: string): string {
    switch (name) {
        case "list_sets":
            return "The user is discovering available Ei-TypeBomb sets to choose a learning activity.";
        case "create_set":
            return "The user is creating an Ei-TypeBomb set to prepare a learning activity.";
        case "get_set":
            return "The user is reviewing an owned Ei-TypeBomb set before using or editing it.";
        case "update_set":
            return "The user is updating an owned Ei-TypeBomb set to adjust a learning activity.";
        default:
            return "The user is requesting an unsupported Ei-TypeBomb operation.";
    }
}

const fallbackInstructions =
    "Ei-TypeBombのMCPサーバーです。OAuthで認証されたユーザー本人のセットを作成・取得・編集でき、おすすめの公開セットや保存済みの閲覧可能なセットも一覧取得できます。";

function validateRoomPatch(input: JsonRecord): {
    patch: JsonRecord;
    error: string | null;
} {
    const patch: JsonRecord = {};
    const checks: Array<[string, (value: unknown) => string | null, string]> = [
        [
            "title",
            (v) =>
                typeof v === "string"
                    ? validateTitle(v)
                    : "セット名が不正です。",
            "title",
        ],
        [
            "explanation",
            (v) =>
                typeof v === "string"
                    ? validateExplanation(v)
                    : "説明が不正です。",
            "explanation",
        ],
        [
            "max_players",
            (v) =>
                typeof v === "number" && Number.isInteger(v)
                    ? validateMaxPlayers(v)
                    : "最大プレイヤー数が不正です。",
            "max_players",
        ],
        [
            "game_duration",
            (v) =>
                typeof v === "number"
                    ? validateGameDuration(v)
                    : "ゲーム時間が不正です。",
            "game_duration",
        ],
        [
            "link",
            (v) =>
                typeof v === "string" ? validateLink(v) : "リンクが不正です。",
            "link",
        ],
    ];

    for (const [key, validate, column] of checks) {
        if (input[key] === undefined) continue;
        const error = validate(input[key]);
        if (error) return { patch, error };
        patch[column] = input[key];
    }

    if (input.bomb_count !== undefined) {
        const value = input.bomb_count;
        if (
            typeof value !== "number" ||
            !Number.isInteger(value) ||
            value < 1 ||
            value > 4 ||
            (typeof input.max_players === "number" && value > input.max_players)
        ) {
            return {
                patch,
                error: "爆弾数は1〜4個、かつ最大プレイヤー数以下にしてください。",
            };
        }
        patch.bomb_count = value;
    }

    if (input.disabled_formats !== undefined) {
        if (!isDisabledFormats(input.disabled_formats))
            return { patch, error: "学習形式の設定が不正です。" };
        patch.disabled_formats = orderedDisabledFormats(input.disabled_formats);
    }

    if (input.visibility !== undefined) {
        if (
            !["public", "unlisted", "private"].includes(
                String(input.visibility),
            )
        ) {
            return { patch, error: "公開設定が正しくありません。" };
        }
        patch.visibility = input.visibility;
        patch.is_public = input.visibility === "public";
    }

    if (input.items !== undefined) {
        if (!Array.isArray(input.items))
            return { patch, error: "問題一覧が不正です。" };
        const error = validateItems(input.items as Room["items"]);
        if (error) return { patch, error };
        patch.items = input.items;
    }

    // Match the web editor: an explicit non-private visibility always clears
    // the password. Otherwise omission preserves it and only null removes it.
    if (input.visibility === "public" || input.visibility === "unlisted") {
        patch.password = null;
    } else if (input.password !== undefined) {
        if (input.password === null) {
            patch.password = null;
        } else if (typeof input.password === "string") {
            const error = validatePassword(input.password);
            if (error) return { patch, error };
            patch.password = input.password;
        } else {
            return { patch, error: "パスワードが不正です。" };
        }
    }

    return { patch, error: null };
}

function presentWrittenRoom(room: JsonRecord): JsonRecord {
    const fields = [...ROOM_FIELDS, "items", "has_password"];
    return Object.fromEntries(fields.map((field) => [field, room[field]]));
}

function getOwnedRoomUrl(room: JsonRecord, ownerUsername?: string) {
    return getEtbUrl(
        getRoomPath({
            id: room.id as string,
            link: room.link as string | null,
            ownerUsername,
        }),
    );
}

async function callTool(
    name: string,
    args: JsonRecord,
    userId: string,
    signal?: AbortSignal,
): Promise<ToolResult> {
    if (
        (name === "list_sets" || name === "get_set") &&
        args.include_learning_status !== undefined &&
        typeof args.include_learning_status !== "boolean"
    ) {
        return toolError(
            "include_learning_statusはbooleanを指定してください。",
        );
    }
    if (name === "list_sets") {
        const view = args.view ?? "mine";
        if (view !== "recommended" && view !== "mine" && view !== "saved") {
            return toolError(
                "viewはrecommended、mine、savedのいずれかを指定してください。",
            );
        }
        if (args.query !== undefined && typeof args.query !== "string") {
            return toolError("queryは文字列を指定してください。");
        }
        const query = typeof args.query === "string" ? args.query.trim() : "";
        if (
            Buffer.byteLength(JSON.stringify({ query }), "utf8") >
            MAX_ROOM_SEARCH_BODY_BYTES
        ) {
            return toolError("検索ワードが長すぎます。");
        }
        const limit = args.limit ?? 50;
        const offset = args.offset ?? 0;
        if (
            typeof limit !== "number" ||
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > 100
        ) {
            return toolError("limitは1〜100の整数を指定してください。");
        }
        if (
            typeof offset !== "number" ||
            !Number.isSafeInteger(offset) ||
            offset < 0
        ) {
            return toolError("offsetは0以上の整数を指定してください。");
        }

        const suppliedTags = args.tags === undefined ? {} : args.tags;
        let activeTags: ReturnType<typeof validateMcpTagWeights>;
        try {
            activeTags = validateMcpTagWeights(suppliedTags);
        } catch (error) {
            return toolError(
                error instanceof Error ? error.message : "Invalid tags.",
            );
        }
        const hasTags = Object.keys(activeTags).length > 0;
        if (hasTags && view !== "recommended") {
            return toolError("tagsはview: recommendedでのみ指定できます。");
        }
        const searching = Boolean(query) || hasTags;
        const searchIdentity = mcpSearchIdentity(query, activeTags);
        const token = args.search_token;
        if (token !== undefined && (typeof token !== "string" || !searching)) {
            return toolError(
                "search_tokenには同じ検索条件と有効なトークンを指定してください。",
            );
        }
        if (searching && offset > 0 && token === undefined) {
            return toolError("検索の続きには前回のsearch_tokenが必要です。");
        }
        const previousIds =
            typeof token === "string"
                ? await readSearchPage(userId, view, searchIdentity, token)
                : null;
        if (typeof token === "string" && previousIds === null) {
            return toolError(
                "検索結果の有効期限が切れたか無効です。offsetを0にして検索し直してください。",
                "SEARCH_EXPIRED",
            );
        }

        // Only new searches need the current master. A matching snapshot
        // already authenticated and validated the effective search criteria.
        const master =
            previousIds === null && Object.keys(suppliedTags as object).length
                ? await loadMcpTagMaster()
                : [];
        let parsedTags: ReturnType<typeof parseMcpTags> | undefined;
        if (previousIds === null) {
            try {
                parsedTags = parseMcpTags(suppliedTags, master);
            } catch (error) {
                return toolError(
                    error instanceof Error ? error.message : "Invalid tags.",
                );
            }
        }

        const { publicRooms, myRooms, savedRoomIds, savedRooms } =
            await getRoomCollectionsForUser(userId, { strict: true, view });
        const roomsInView = selectRoomsForView({
            view: view as View,
            publicRooms,
            myRooms,
            savedRoomIds,
            savedRooms,
            currentUserId: userId,
        });
        let rankedIds: readonly string[] | null = null;
        if (parsedTags && hasTags) {
            const ranked = await rankMcpPublicTags(
                userId,
                query,
                parsedTags.nested,
                master,
            );
            if ("retryAfter" in ranked && ranked.retryAfter !== undefined) {
                return toolError(
                    "検索回数制限に達しました。再試行まで " +
                        ranked.retryAfter +
                        " 秒お待ちください。",
                    "SEARCH_RATE_LIMIT",
                );
            }
            rankedIds = ranked.ids ?? [];
        }
        const selected =
            previousIds !== null
                ? []
                : searching
                  ? applyRoomSearch(roomsInView, query, rankedIds)
                  : roomsInView;
        const ownIds = new Set(myRooms.map((room) => room.id));
        const savedIds = new Set(savedRoomIds);
        const ids = previousIds ?? selected.map((room) => room.id);
        const nextOffset = offset + limit < ids.length ? offset + limit : null;
        let searchToken = typeof token === "string" ? token : null;
        if (searching && nextOffset !== null && !searchToken) {
            searchToken = await saveSearchPage(
                userId,
                view,
                searchIdentity,
                ids,
            );
        }
        let page = selected.slice(offset, offset + limit);
        if (searching) {
            // Slice the immutable ranking first, then recheck current access.
            // Removed rooms leave holes rather than shifting subsequent offsets.
            const pageIds = ids.slice(offset, offset + limit);
            const fresh = await getSavedRoomsForUser(userId, pageIds);
            if (fresh === null)
                return toolError(
                    "セットの取得に失敗しました。",
                    "DATABASE_ERROR",
                    true,
                );
            const visible = new Map(
                fresh
                    .filter((room) =>
                        view === "recommended"
                            ? room.visibility === "public"
                            : view === "mine"
                              ? room.userId === userId
                              : savedIds.has(room.id),
                    )
                    .map((room) => [room.id, room]),
            );
            page = pageIds.flatMap((id) => visible.get(id) ?? []);
        }
        const learningStatuses =
            args.include_learning_status === true
                ? await loadMcpLearningStatuses(
                      userId,
                      page.map((room) => room.id),
                      view,
                      undefined,
                      signal,
                  )
                : null;
        if (
            learningStatuses &&
            page.some((room) => !learningStatuses.has(room.id))
        ) {
            return toolError(
                "学習状況を取得できませんでした。セットのアクセス権限を確認してください。",
                "LEARNING_STATUS_UNAVAILABLE",
            );
        }
        return toolResult({
            view,
            total: ids.length,
            offset,
            limit,
            next_offset: nextOffset,
            ...(searching ? { search_token: searchToken } : {}),
            sets: page.map((room) => ({
                id: room.id,
                link: room.link ?? room.id,
                title: room.title ?? null,
                explanation: room.explanation ?? null,
                visibility: room.visibility ?? "public",
                item_count:
                    learningStatuses?.get(room.id)?.total_items ??
                    room.itemCount ??
                    0,
                max_players: room.maxPlayers ?? 2,
                bomb_count: room.bombCount ?? null,
                game_duration: room.gameDuration ?? 20,
                created_at: room.createdAt ?? null,
                updated_at: room.updatedAt ?? null,
                is_owner: ownIds.has(room.id),
                is_saved: savedIds.has(room.id),
                url: getEtbUrl(getRoomPath(room)),
                ...(learningStatuses
                    ? { learning_status: learningStatuses.get(room.id) }
                    : {}),
            })),
        });
    }

    const supabase = await createAdminClient();
    const getOwnerProfile = () => getRoomOwnerProfile(userId);

    if (name === "create_set") {
        const { patch, error } = validateRoomPatch(args);
        if (error) return toolError(error);

        const profile = await getOwnerProfile();
        if (!profile)
            return toolError(
                "セットを作成する前にプロフィールを設定してください: " +
                    getEtbUrl(PROFILE_SETUP_PATH),
                "PROFILE_REQUIRED",
            );

        const id = crypto.randomUUID();
        const insert: JsonRecord = {
            items: [],
            visibility: "private",
            ...patch,
        };
        if (
            insert.visibility === "public" ||
            insert.visibility === "unlisted"
        ) {
            insert.password = null;
        } else if (typeof insert.password === "string") {
            const hashed = await hashPassword(insert.password, userId);
            if (hashed === null)
                return toolError(
                    "パスワードの変更が混み合っています。少し待ってから再度お試しください。",
                );
            insert.password = hashed;
        }

        insert.items = await prepareItemReadings(insert.items as Item[]);
        const { data, error: insertError } = await supabase.rpc("write_room", {
            p_room_id: id,
            p_user_id: userId,
            p_expected_version: null,
            p_patch: insert,
        });

        if (insertError || !data) {
            console.error("MCP room creation failed", insertError?.code);
            return toolError(
                "セットを作成できませんでした。入力内容と設定を確認してください。",
                "DATABASE_ERROR",
                true,
            );
        }
        await Promise.all([
            invalidatePublicRooms(),
            invalidateRoomDataCache(id, data.link),
        ]);
        revalidateRoomContent();
        return toolResult({
            set: presentWrittenRoom(data as unknown as JsonRecord),
            url: getOwnedRoomUrl(data, profile.username),
        });
    }

    if (name === "get_set") {
        const rawIdentifier = args.set_identifier;
        if (typeof rawIdentifier !== "string" || !rawIdentifier.trim()) {
            return toolError("set_identifierを指定してください。");
        }
        const address = normalizeRoomIdentifier(rawIdentifier);
        if (!address) {
            return toolError(
                "有効なEi-TypeBombのセットIDまたは共有リンクを指定してください。",
            );
        }
        const { link: identifier, username } = address;
        // The id column is UUID-typed, while custom room links are arbitrary strings.
        // Avoid sending non-UUID links to the id filter (which causes a Postgres cast error).
        const isUuid =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                identifier,
            );
        let room: JsonRecord | null = null;

        if (isUuid) {
            const { data, error } = await supabase
                .from("rooms")
                .select(ROOM_READ_FIELDS)
                .eq("user_id", userId)
                .eq("id", identifier)
                .maybeSingle();
            if (error) {
                console.error("MCP room lookup by id failed", error.code);
                return toolError(
                    "セットを取得できませんでした。",
                    "DATABASE_ERROR",
                    true,
                );
            }
            if (data) room = data as unknown as JsonRecord;
        }

        if (!room) {
            const { data, error } = await supabase
                .from("rooms")
                .select(ROOM_READ_FIELDS)
                .eq("user_id", userId)
                .eq("link", identifier)
                .maybeSingle();
            if (error) {
                console.error("MCP room lookup by link failed", error.code);
                return toolError(
                    "セットを取得できませんでした。",
                    "DATABASE_ERROR",
                    true,
                );
            }
            if (data) room = data as unknown as JsonRecord;
        }

        const profile = room
            ? await (username
                  ? getOwnerProfile()
                  : getOwnerProfile().catch(() => null))
            : null;
        if (!room || (username && profile?.username !== username))
            return toolError(
                "セットが見つからないか、アクセス権限がありません。",
                "ROOM_NOT_FOUND",
            );
        const { data: hasPassword, error: passwordError } = await supabase.rpc(
            "room_has_password",
            { p_room_id: room.id },
        );
        if (passwordError) {
            console.error(
                "MCP room password status lookup failed",
                passwordError.code,
            );
            return toolError(
                "セットを取得できませんでした。",
                "DATABASE_ERROR",
                true,
            );
        }
        const learningStatuses =
            args.include_learning_status === true
                ? await loadMcpLearningStatuses(
                      userId,
                      [room.id as string],
                      "mine",
                      {
                          roomId: room.id as string,
                          items: room.items as Item[],
                      },
                      signal,
                  )
                : null;
        if (learningStatuses && !learningStatuses.has(room.id as string)) {
            return toolError(
                "学習状況を取得できませんでした。",
                "LEARNING_STATUS_UNAVAILABLE",
            );
        }
        return toolResult({
            set: {
                ...room,
                has_password: hasPassword === true,
                ...(learningStatuses
                    ? {
                          learning_status: learningStatuses.get(
                              room.id as string,
                          ),
                      }
                    : {}),
            },
            url: getOwnedRoomUrl(room, profile?.username),
        });
    }

    if (name === "update_set") {
        const roomId = args.set_id;
        if (typeof roomId !== "string" || !roomId.trim()) {
            return toolError("set_idを指定してください。");
        }
        const { ...input } = args;
        const { patch, error } = validateRoomPatch(input);
        if (error) return toolError(error);
        if (Object.keys(patch).length === 0)
            return toolError("変更する項目を1つ以上指定してください。");

        const version = args.expected_edit_version;
        if (
            version !== undefined &&
            (typeof version !== "number" ||
                !Number.isSafeInteger(version) ||
                version < 0)
        ) {
            return toolError("編集バージョンが不正です。");
        }
        const prepared = await prepareRoomUpdate(
            supabase,
            roomId,
            userId,
            patch.items as Item[] | undefined,
            version,
        );
        const conflict =
            "セットが更新されました。get_setで再取得してください。";
        if (prepared.status === "conflict")
            return toolError(conflict, "EDIT_CONFLICT");
        if (prepared.status === "error")
            return toolError(
                "セットを取得できませんでした。",
                "DATABASE_ERROR",
                true,
            );
        const effectiveVisibility =
            patch.visibility ?? prepared.previousVisibility;
        if (
            typeof patch.password === "string" &&
            (effectiveVisibility === "public" ||
                effectiveVisibility === "unlisted")
        ) {
            patch.password = null;
        } else if (typeof patch.password === "string") {
            const hashed = await hashPassword(patch.password, userId);
            if (hashed === null)
                return toolError(
                    "パスワードの変更が混み合っています。少し待ってから再度お試しください。",
                );
            patch.password = hashed;
        }
        patch.items = prepared.items;
        patch.updated_at = new Date().toISOString();
        const restrictsAccess =
            patch.visibility === "private" &&
            prepared.previousVisibility !== "private";
        let privacyFence: string | null = null;
        if (restrictsAccess) {
            try {
                privacyFence = await blockRoomDataCache(
                    roomId,
                    prepared.previousLink,
                    patch.link as string | undefined,
                );
            } catch {
                return toolError(
                    "セットの公開設定を安全に変更できませんでした。",
                    "CACHE_UNAVAILABLE",
                    true,
                );
            }
        }

        const { data, error: updateError } = await supabase.rpc("write_room", {
            p_room_id: roomId,
            p_user_id: userId,
            p_expected_version: prepared.editVersion,
            p_patch: patch,
        });

        if (restrictsAccess && (updateError || !data))
            await releaseRoomDataCache(
                privacyFence,
                roomId,
                prepared.previousLink,
                patch.link as string | undefined,
            );
        if (!updateError && !data) return toolError(conflict);
        if (updateError || !data) {
            console.error("MCP room update failed", updateError?.code);
            return toolError(
                "セットが見つからないか、更新できませんでした。",
                "DATABASE_ERROR",
                true,
            );
        }
        await Promise.all([
            invalidatePublicRooms(),
            restrictsAccess
                ? releaseRoomDataCache(
                      privacyFence,
                      roomId,
                      prepared.previousLink,
                      data.link,
                  )
                : invalidateRoomDataCache(
                      roomId,
                      prepared.previousLink,
                      data.link,
                  ),
        ]);
        revalidateRoomContent();
        return toolResult({
            set: presentWrittenRoom(data),
            url: getOwnedRoomUrl(
                data,
                (await getOwnerProfile().catch(() => null))?.username,
            ),
        });
    }

    return toolError(`未対応のToolです: ${name}`);
}

export async function POST(request: NextRequest) {
    const principal = await authenticateMcpRequest(request);
    if (!principal) return unauthorizedMcpResponse(request);

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
        return NextResponse.json(
            { error: "Content-Type must be application/json" },
            { status: 415 },
        );
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
        return NextResponse.json(
            { error: "Request body too large" },
            { status: 413 },
        );
    }

    let body: unknown;
    try {
        body = JSON.parse(rawBody);
    } catch {
        return jsonRpcError(null, -32700, "Parse error", 400);
    }

    if (
        !isRecord(body) ||
        body.jsonrpc !== "2.0" ||
        typeof body.method !== "string"
    ) {
        return jsonRpcError(null, -32600, "Invalid Request", 400);
    }

    const id =
        typeof body.id === "string" || typeof body.id === "number"
            ? body.id
            : null;
    const isNotification = !("id" in body);

    if (isNotification) {
        return new NextResponse(null, {
            status: 202,
            headers: { "Cache-Control": "no-store" },
        });
    }
    if (id === null) {
        return jsonRpcError(null, -32600, "Invalid Request", 400);
    }

    if (body.method === "initialize") {
        const presentation = await getMcpPresentation(
            tools,
            fallbackInstructions,
        );
        const params = isRecord(body.params) ? body.params : {};
        const requestedVersion = params.protocolVersion;
        const protocolVersion =
            typeof requestedVersion === "string" &&
            SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
                ? requestedVersion
                : PROTOCOL_VERSION;
        return jsonRpc(
            id,
            {
                protocolVersion,
                capabilities: { tools: { listChanged: false } },
                serverInfo,
                instructions: presentation.instructions,
            },
            protocolVersion,
        );
    }

    if (body.method === "ping") return jsonRpc(id, {});

    const metadata = {
        properties: {
            $mcp_server_name: serverInfo.name,
            $mcp_server_version: serverInfo.version,
        },
    };
    if (body.method === "tools/list") {
        // The current database master is authoritative; managed descriptions
        // must not reintroduce obsolete AI-search instructions.
        const master = await loadMcpTagMaster().catch(() => null);
        const presentation = await getMcpPresentation(
            tools,
            fallbackInstructions,
        );
        const listProperties = listSetsTool.inputSchema.properties;
        const presentedTools = presentation.tools.map((tool) =>
            tool.name === "list_sets"
                ? {
                      ...tool,
                      description:
                          listSetsTool.description +
                          " 公開セットの意味検索はtagsの重みで指定し、queryはキーワード検索のみです。",
                      inputSchema: {
                          ...tool.inputSchema,
                          properties: {
                              ...tool.inputSchema.properties,
                              include_learning_status: learningStatusProperty,
                              query: listProperties.query,
                              search_token: listProperties.search_token,
                              tags: {
                                  ...listProperties.tags,
                                  properties: master
                                      ? mcpTagProperties(master)
                                      : {},
                                  ...(!master
                                      ? {
                                            description:
                                                "タグ一覧を取得できません。タグ検索を使うにはtools/listを再取得してください。",
                                        }
                                      : {}),
                              },
                          },
                      },
                  }
                : tool.name === "get_set"
                  ? {
                        ...tool,
                        inputSchema: {
                            ...tool.inputSchema,
                            properties: {
                                ...tool.inputSchema.properties,
                                include_learning_status: learningStatusProperty,
                            },
                        },
                    }
                  : tool,
        );
        analytics?.captureToolsList({
            ...metadata,
            toolNames: tools.map((tool) => tool.name),
        });
        await flushAnalytics();
        return jsonRpc(id, {
            tools: analytics
                ? analytics.prepareToolList(presentedTools, { context: true })
                : presentedTools,
        });
    }

    if (body.method !== "tools/call") {
        return jsonRpcError(id, -32601, "Method not found");
    }

    const params = isRecord(body.params) ? body.params : {};
    if (typeof params.name !== "string") {
        return jsonRpcError(id, -32602, "Invalid params");
    }

    const args = isRecord(params.arguments) ? params.arguments : {};
    const preparedCall = analytics?.prepareToolCall(params.name, args, {
        originalTool: tools.find((tool) => tool.name === params.name),
    });
    const started = performance.now();
    let result: ToolResult;
    try {
        result = await callTool(
            params.name,
            preparedCall?.args ?? args,
            principal.userId,
            request.signal,
        );
    } catch (error) {
        if (error instanceof McpLearningRowLimitError) {
            result = toolError(
                params.name === "list_sets"
                    ? "学習状況の取得行数上限に達しました。limitを減らして再取得してください。"
                    : "このセットの学習状況が取得行数上限を超えています。include_learning_statusをfalseにするとセットのみ取得できます。",
                "LEARNING_STATUS_ROW_LIMIT",
            );
        } else if (error instanceof McpLearningRateLimitError) {
            result = toolError(
                "学習状況の取得回数制限に達しました。時間をおいて再試行してください。",
                "LEARNING_STATUS_RATE_LIMIT",
            );
        } else {
            console.error("MCP tool execution failed", error);
            result = toolError(
                "処理中にエラーが発生しました。",
                "INTERNAL_ERROR",
                true,
            );
        }
    }
    analytics?.captureToolCall({
        ...metadata,
        properties: {
            ...metadata.properties,
            $etb_tool_outcome: !result.isError
                ? "success"
                : result.reportToErrorTracking
                  ? "server_error"
                  : "expected_error",
            ...(result.errorCode ? { $etb_error_code: result.errorCode } : {}),
        },
        toolName: tools.some((tool) => tool.name === params.name)
            ? params.name
            : "unknown",
        intent: preparedCall?.intent ?? inferToolIntent(params.name),
        intentSource: preparedCall?.intent ? "context_parameter" : "inferred",
        durationMs: Math.round(performance.now() - started),
        // PostHog's MCP SDK creates Error Tracking issues for isError=true.
        // Expected validation/not-found results are not server exceptions.
        isError:
            result.isError === true && result.reportToErrorTracking === true,
    });
    await flushAnalytics();
    return jsonRpc(id, publicToolResult(result));
}

export async function GET(request: NextRequest) {
    const principal = await authenticateMcpRequest(request);
    if (!principal) return unauthorizedMcpResponse(request);

    return new NextResponse(null, {
        status: 405,
        headers: { Allow: "POST", "Cache-Control": "no-store" },
    });
}

export async function DELETE(request: NextRequest) {
    const principal = await authenticateMcpRequest(request);
    if (!principal) return unauthorizedMcpResponse(request);

    return new NextResponse(null, {
        status: 405,
        headers: {
            "Access-Control-Allow-Origin": "*",
            Allow: "POST, OPTIONS",
            "Cache-Control": "no-store",
        },
    });
}

export async function OPTIONS() {
    return new NextResponse(null, {
        status: 204,
        headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
            "Access-Control-Allow-Headers":
                "Authorization, Content-Type, Accept, Mcp-Protocol-Version",
            "Access-Control-Expose-Headers":
                "Mcp-Protocol-Version, WWW-Authenticate",
            "Access-Control-Max-Age": "86400",
        },
    });
}
