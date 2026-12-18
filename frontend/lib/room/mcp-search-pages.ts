import "server-only";
import { randomUUID, createHash } from "node:crypto";
import type { mcpSearchIdentity } from "./mcp-tag-search";
type SearchIdentity = ReturnType<typeof mcpSearchIdentity>;
import {
    getDeploymentCacheNamespace,
    isUpstashConfigured,
    runUpstashCommand,
} from "./upstash-rest";

const TTL = 300;
const MAX_LOCAL = 128;
const MAX_IDS = 100_000;
type Snapshot = { ids: string[]; expiresAt: number };
const local = new Map<string, Snapshot>();
const key = (
    userId: string,
    view: string,
    query: SearchIdentity,
    token: string,
) =>
    "etb:mcp-search:v1:" +
    encodeURIComponent(
        process.env.UPSTASH_CACHE_NAMESPACE ??
            process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL ??
            getDeploymentCacheNamespace(),
    ) +
    ":" +
    createHash("sha256")
        .update(JSON.stringify([userId, view, query, token]))
        .digest("hex");

export async function saveSearchPage(
    userId: string,
    view: string,
    query: SearchIdentity,
    ids: string[],
) {
    if (ids.length > MAX_IDS) throw new Error("Search result too large");
    const token = randomUUID();
    const cacheKey = key(userId, view, query, token);
    const snapshot = { ids, expiresAt: Date.now() + TTL * 1000 };
    if (isUpstashConfigured()) {
        try {
            if (
                (await runUpstashCommand<string>([
                    "SET",
                    cacheKey,
                    JSON.stringify(snapshot),
                    "EX",
                    TTL,
                ])) === "OK"
            )
                return token;
        } catch {
            /* Explicit expiry on another instance is safer than re-ranking. */
        }
    }
    for (const [k, value] of local)
        if (value.expiresAt <= Date.now()) local.delete(k);
    while (local.size >= MAX_LOCAL) {
        const oldest = local.keys().next().value;
        if (oldest === undefined) break;
        local.delete(oldest);
    }
    local.set(cacheKey, snapshot);
    return token;
}

export async function readSearchPage(
    userId: string,
    view: string,
    query: SearchIdentity,
    token: string,
): Promise<string[] | null> {
    if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
    const cacheKey = key(userId, view, query, token);
    let snapshot: unknown = local.get(cacheKey);
    if (!snapshot && isUpstashConfigured()) {
        try {
            const encoded = await runUpstashCommand<string>(["GET", cacheKey]);
            if (typeof encoded === "string") snapshot = JSON.parse(encoded);
        } catch {
            return null;
        }
    }
    if (
        !snapshot ||
        typeof snapshot !== "object" ||
        !("expiresAt" in snapshot) ||
        typeof snapshot.expiresAt !== "number" ||
        snapshot.expiresAt <= Date.now() ||
        !("ids" in snapshot) ||
        !Array.isArray(snapshot.ids) ||
        snapshot.ids.length > MAX_IDS ||
        !snapshot.ids.every((id: unknown) => typeof id === "string")
    )
        return null;
    return snapshot.ids;
}
