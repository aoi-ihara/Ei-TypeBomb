// Shared by authenticated Web and MCP search requests in this process.
export const MAX_ROOM_SEARCH_BODY_BYTES = 1024;
const cooldownMs = 5_000;
const maxTrackedUsers = 1024;
const pendingUsers = new Set<string>();
const lastRequest = new Map<string, number>();

export function beginRoomSearch(requester: string): (() => void) | null {
    const now = Date.now();
    for (const [id, timestamp] of lastRequest) {
        if (now - timestamp >= cooldownMs) lastRequest.delete(id);
    }
    if (
        pendingUsers.has(requester) ||
        lastRequest.has(requester) ||
        pendingUsers.size >= maxTrackedUsers ||
        lastRequest.size >= maxTrackedUsers
    )
        return null;
    pendingUsers.add(requester);
    lastRequest.set(requester, now);
    return () => {
        pendingUsers.delete(requester);
    };
}
