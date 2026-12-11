/**
 * Check the current room policy before using cached game state. The game JWT
 * is still verified locally first, and the database checks its current access
 * against the same RLS policy used to load a room's contents.
 */
export async function canReadPlayableRoom(
    roomId: string,
    token: string,
    env: {
        NEXT_PUBLIC_SUPABASE_URL?: string;
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
    },
): Promise<boolean> {
    const {
        NEXT_PUBLIC_SUPABASE_URL: origin,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    } = env;
    if (!origin || !key)
        throw new Error("Supabase environment variables are missing");
    const url = new URL("/rest/v1/playable_rooms", origin);
    url.searchParams.set("id", "eq." + roomId);
    url.searchParams.set("select", "id");
    url.searchParams.set("limit", "1");
    const response = await fetch(url, {
        headers: { apikey: key, Authorization: "Bearer " + token },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
        const error = await response.json().catch(() => null);

        throw new Error(
            `Room access lookup failed: HTTP ${response.status}, ` +
                `code=${error?.code ?? "unknown"}, ` +
                `message=${error?.message ?? "unknown"}`,
        );
    }
    const rows: unknown = await response.json();
    return Array.isArray(rows) && rows.some((row) => row?.id === roomId);
}
