// An opaque notification, never an account ID or a session/token.
export const VIEWER_AUTH_CHANGE_KEY = "etb:viewer-auth-change";

export function notifyViewerAuthChanged() {
    try {
        localStorage.setItem(VIEWER_AUTH_CHANGE_KEY, crypto.randomUUID());
    } catch {
        // Cookie change / visibility detection is the fallback.
    }
}

// Compare only in memory. Supabase SSR splits larger auth cookies into chunks.
export function viewerAuthCookies(cookie: string) {
    return cookie
        .split(";")
        .map((part) => part.trim())
        .filter((part) => /^sb-[^=]+-auth-token(?:\.\d+)?=/.test(part))
        .sort()
        .join(";");
}
