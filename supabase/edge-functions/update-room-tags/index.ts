import {
    createRoomTagRequest,
    parseRoomTagScores,
    roomTagContentSchema,
    roomTagMasterSchema,
} from "./room-tag-preview.ts";

const batchTimeoutMs = 115_000;
const concurrency = 4;
const maxJevRequestBytes = 96 * 1024;
const postHogPromptName = "etb-tag-creation";

class JobError extends Error {
    constructor(
        readonly code: string,
        readonly upstreamStatus?: number,
    ) {
        super(code);
    }
}

async function fetchJson(
    url: string | URL,
    init: RequestInit,
    service: string,
    signal: AbortSignal,
): Promise<unknown> {
    try {
        const response = await fetch(url, {
            ...init,
            signal,
            redirect: "error",
            cache: "no-store",
        });
        if (!response.ok) {
            await response.body?.cancel();
            throw new JobError(`${service}_HTTP_ERROR`, response.status);
        }
        return await response.json();
    } catch (error) {
        if (error instanceof JobError) throw error;
        throw new JobError(
            `${service}_${signal.aborted ? "TIMEOUT" : "REQUEST_FAILED"}`,
        );
    }
}

function promptAppHost(host: string): string {
    const url = new URL(host);
    if (url.protocol !== "https:" || url.username || url.password)
        throw new JobError("POSTHOG_INVALID_HOST");
    if (url.hostname === "us.i.posthog.com") url.hostname = "us.posthog.com";
    if (url.hostname === "eu.i.posthog.com") url.hostname = "eu.posthog.com";
    return url.toString().replace(/\/+$/, "");
}

async function getTagCreationPrompt(
    host: string,
    token: string,
    personalApiKey: string,
    deadline: AbortSignal,
): Promise<string> {
    const url = new URL(
        `${promptAppHost(host)}/api/environments/@current/llm_prompts/name/${postHogPromptName}/`,
    );
    if (url.protocol !== "https:" || url.username || url.password) {
        throw new JobError("POSTHOG_INVALID_HOST");
    }
    url.searchParams.set("token", token);
    url.searchParams.set("label", "production");
    const result = await fetchJson(
        url,
        {
            headers: { Authorization: `Bearer ${personalApiKey}` },
        },
        "POSTHOG",
        AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
    );
    if (
        typeof result !== "object" ||
        result === null ||
        !("name" in result) ||
        result.name !== postHogPromptName ||
        !("version" in result) ||
        typeof result.version !== "number" ||
        !("prompt" in result) ||
        typeof result.prompt !== "string" ||
        !result.prompt.trim()
    ) {
        throw new JobError("POSTHOG_INVALID_PROMPT");
    }
    return result.prompt;
}

const env = (key: string) => Deno.env.get(key)?.trim();
const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

Deno.serve(async (request) => {
    if (request.method !== "POST")
        return json({ error: "METHOD_NOT_ALLOWED" }, 405);

    // Only the database can authorize a batch. The request body is ignored.
    const token = /^Bearer ([a-f0-9]{64})$/.exec(
        request.headers.get("Authorization") ?? "",
    )?.[1];
    if (!token) return json({ error: "UNAUTHORIZED" }, 401);

    const supabaseUrl = env("SUPABASE_URL");
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey)
        return json({ error: "SUPABASE_NOT_CONFIGURED" }, 503);

    const deadline = AbortSignal.timeout(batchTimeoutMs);
    const database = (path: string, args?: Record<string, unknown>) =>
        fetchJson(
            `${supabaseUrl}/rest/v1/${path}`,
            {
                method: args ? "POST" : "GET",
                headers: {
                    Authorization: `Bearer ${serviceKey}`,
                    apikey: serviceKey,
                    "Content-Type": "application/json",
                },
                body: args ? JSON.stringify(args) : undefined,
            },
            "DATABASE",
            AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
        );
    const rpc = (name: string, args: Record<string, unknown>) =>
        database(`rpc/${name}`, args);

    try {
        const roomIds = await rpc("claim_room_tag_batch", { p_token: token });
        if (roomIds === null) return json({ error: "UNAUTHORIZED" }, 401);
        if (
            !Array.isArray(roomIds) ||
            !roomIds.every((id): id is string => typeof id === "string")
        ) {
            throw new JobError("DATABASE_INVALID_BATCH");
        }

        let attempted = 0;
        let updated = 0;
        let stale = 0;
        let failed = 0;
        let stopped: string | undefined;
        const result = () => ({
            selected: roomIds.length,
            attempted,
            updated,
            stale,
            failed,
            unstarted: roomIds.length - attempted,
            ...(stopped ? { stopped } : {}),
        });
        if (!roomIds.length) return json(result());

        const jevKey = env("JEV_API_KEY");
        const personalApiKey = env("POSTHOG_PERSONAL_API_KEY");
        const projectToken =
            env("POSTHOG_PROJECT_TOKEN") ||
            env("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN") ||
            env("NEXT_PUBLIC_POSTHOG_KEY") ||
            (jevKey && personalApiKey
                ? await rpc("get_room_tag_posthog_project_token", {})
                : null);
        const host =
            env("POSTHOG_HOST") ||
            env("NEXT_PUBLIC_POSTHOG_HOST") ||
            "https://us.posthog.com";
        if (
            !jevKey ||
            !personalApiKey ||
            typeof projectToken !== "string" ||
            !projectToken.trim()
        ) {
            return json(
                {
                    error: "MISSING_CONFIGURATION",
                    jevKeyConfigured: Boolean(jevKey),
                    postHogPersonalKeyConfigured: Boolean(personalApiKey),
                    postHogProjectTokenConfigured: Boolean(projectToken),
                },
                503,
            );
        }

        const [rawMaster, prompt] = await Promise.all([
            database(
                "tags?select=category,tags,question_template&order=category",
            ),
            getTagCreationPrompt(
                host,
                projectToken.trim(),
                personalApiKey,
                deadline,
            ),
        ]);
        const master = roomTagMasterSchema.safeParse(rawMaster);
        if (!master.success || !master.data.some(({ tags }) => tags.length)) {
            throw new JobError("INVALID_TAG_MASTER");
        }

        const masterData = master.data;
        const processRoom = async (roomId: string) => {
            attempted++;
            let stage = "READ_ROOM_FAILED";
            try {
                const row = await rpc("read_room_for_tag_analysis", {
                    p_room_id: roomId,
                });
                if (row === null) {
                    stale++;
                    return;
                }

                stage = "INVALID_ROOM";
                const room = roomTagContentSchema.safeParse(row);
                if (
                    !room.success ||
                    typeof row !== "object" ||
                    !("edit_version" in row) ||
                    typeof row.edit_version !== "string" ||
                    !/^-?\d+$/.test(row.edit_version)
                ) {
                    throw new JobError(stage);
                }

                stage = "JEV_REQUEST_BUILD_FAILED";
                const { request: payload, entries } = createRoomTagRequest(
                    room.data,
                    masterData,
                    prompt,
                );
                const body = JSON.stringify(payload);
                if (
                    new TextEncoder().encode(body).byteLength >
                    maxJevRequestBytes
                ) {
                    throw new JobError("JEV_REQUEST_TOO_LARGE");
                }
                if (stopped || deadline.aborted) {
                    failed++;
                    return;
                }

                const answers = await fetchJson(
                    "https://api.typesafe.ai/v1/systemone",
                    {
                        method: "POST",
                        headers: {
                            Authorization: `Bearer ${jevKey}`,
                            "Content-Type": "application/json",
                        },
                        body,
                    },
                    "JEV",
                    AbortSignal.any([deadline, AbortSignal.timeout(25_000)]),
                );

                stage = "JEV_RESPONSE_INVALID";
                const tags = parseRoomTagScores(answers, entries);
                stage = "SAVE_ROOM_FAILED";
                const saved = await rpc("save_room_tag_analysis_checked", {
                    p_room_id: roomId,
                    p_edit_version: row.edit_version,
                    p_tags: tags,
                    p_master: rawMaster,
                });
                if (saved === true) updated++;
                else if (saved === false) stale++;
                else throw new JobError("DATABASE_INVALID_SAVE");
            } catch (error) {
                failed++;
                const code = error instanceof JobError ? error.code : stage;
                const upstreamStatus =
                    error instanceof JobError
                        ? error.upstreamStatus
                        : undefined;
                if (
                    code === "JEV_HTTP_ERROR" &&
                    (upstreamStatus === 401 ||
                        upstreamStatus === 403 ||
                        upstreamStatus === 429)
                ) {
                    stopped = `JEV_HTTP_${upstreamStatus}`;
                }
                console.warn("update-room-tags room failure", {
                    code,
                    upstreamStatus,
                    roomId,
                });
            }
        };

        let nextRoom = 0;
        const worker = async () => {
            while (!stopped && !deadline.aborted && nextRoom < roomIds.length) {
                await processRoom(roomIds[nextRoom++]);
            }
        };
        await Promise.all(
            Array.from(
                { length: Math.min(concurrency, roomIds.length) },
                worker,
            ),
        );
        if (deadline.aborted) stopped ??= "BATCH_TIMEOUT";
        const summary = result();
        console.info("update-room-tags batch", summary);
        return json(summary, failed || stopped ? 502 : 200);
    } catch (error) {
        const code = error instanceof JobError ? error.code : "BATCH_FAILED";
        const upstreamStatus =
            error instanceof JobError ? error.upstreamStatus : undefined;
        console.warn("update-room-tags batch failure", {
            code,
            upstreamStatus,
        });
        return json({ error: code, upstreamStatus }, 502);
    }
});
