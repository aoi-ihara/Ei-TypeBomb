import { AuthDiagnosticError } from "./authDiagnostics";

// Explicit diagnostic codes only; never reflect arbitrary upstream values.
const SAFE_ROOM_ACCESS_CODES = new Set([
    "PGRST000",
    "PGRST001",
    "PGRST002",
    "PGRST003",
    "PGRST204",
    "PGRST205",
    "PGRST301",
    "PGRST302",
    "PGRST303",
    "42501",
    "42P01",
    "57014",
    "53300",
]);

/**
 * Check the current room policy before using cached game state. The game JWT
 * is still verified locally first, and the database checks its current access
 * against the same RLS policy used to load a room's contents.
 */
export async function canReadPlayableRoom(
    roomId: string,
    token: string,
    env: {
        NEXT_PUBLIC_ETB_API_SUPABASE_URL?: string;
        NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE?: string;
    },
): Promise<boolean> {
    const {
        NEXT_PUBLIC_ETB_API_SUPABASE_URL: origin,
        NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE: key,
    } = env;
    if (!origin || !key)
        throw new AuthDiagnosticError(
            "room_access",
            "ROOM_ACCESS_CONFIG_INVALID",
            "Supabase environment variables are missing",
        );
    let url: URL;
    try {
        url = new URL("/rest/v1/playable_rooms", origin);
    } catch {
        throw new AuthDiagnosticError(
            "room_access",
            "ROOM_ACCESS_CONFIG_INVALID",
        );
    }
    url.searchParams.set("id", "eq." + roomId);
    url.searchParams.set("select", "id");
    url.searchParams.set("limit", "1");
    const response = await fetch(url, {
        headers: { apikey: key, Authorization: "Bearer " + token },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
    }).catch(() => {
        throw new AuthDiagnosticError("room_access", "ROOM_ACCESS_UNAVAILABLE");
    });
    if (!response.ok) {
        const error: unknown = await response.json().catch(() => null);
        const code =
            error !== null &&
            typeof error === "object" &&
            "code" in error &&
            typeof error.code === "string" &&
            SAFE_ROOM_ACCESS_CODES.has(error.code)
                ? error.code
                : "unknown";
        // Upstream free-form messages may contain internal data. Never log them.
        throw new AuthDiagnosticError(
            "room_access",
            "ROOM_ACCESS_HTTP_ERROR",
            `Room access lookup failed: HTTP ${response.status}, code=${code}`,
            response.status,
            code,
        );
    }
    const rows: unknown = await response.json().catch(() => {
        throw new AuthDiagnosticError("room_access", "ROOM_ACCESS_UNAVAILABLE");
    });
    return Array.isArray(rows) && rows.some((row) => row?.id === roomId);
}
