// Match the username CHECK constraint on ei_typebomb_user_profiles.
export const USERNAME_PATTERN = "[a-z0-9][a-z0-9_.-]{1,30}[a-z0-9]";
const usernamePattern = new RegExp(`^${USERNAME_PATTERN}$`);
export const isUsername = (username: string) => usernamePattern.test(username);

export const getProfileUsername = (handle: string): string | null => {
    const username = handle.slice(1);
    return handle.startsWith("@") && isUsername(username) ? username : null;
};

export const getProfilePath = (username: string): `/@${string}` =>
    `/@${username}`;
export const getProfileMorphKey = (username: string) => `profile:${username}`;

export type RoomAddress = {
    id: string;
    link?: string | null;
    ownerUsername?: string | null;
};

export type RoomSubroute = "edit" | "offline" | "online";
export type RoomQuery = Record<string, string | string[] | undefined>;
export type RoomRoute = {
    link: string;
    username: string | null;
    subroute: RoomSubroute | undefined;
};

export function getRoomPath(
    room: RoomAddress,
    subroute?: RoomSubroute,
): `/${string}` {
    const prefix =
        room.ownerUsername && isUsername(room.ownerUsername)
            ? getProfilePath(room.ownerUsername)
            : "";
    const slug = encodeURIComponent(room.link || room.id);
    const suffix = subroute ? "/" + subroute : "";
    return prefix ? `${prefix}/${slug}${suffix}` : `/${slug}${suffix}`;
}

export function withRoomQuery(path: string, query: RoomQuery): string {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
        for (const entry of Array.isArray(value) ? value : [value]) {
            if (entry !== undefined) params.append(name, entry);
        }
    }
    const search = params.toString();
    return search ? `${path}?${search}` : path;
}

export function parseRoomSegments(segments: string[]): RoomRoute | null {
    const namespaced = segments[0]?.startsWith("@");
    const username = namespaced ? getProfileUsername(segments[0]) : null;
    const [link, subroute, ...rest] = namespaced ? segments.slice(1) : segments;
    if (
        (namespaced && !username) ||
        !link ||
        link.includes("/") ||
        rest.length > 0
    )
        return null;
    if (
        subroute !== undefined &&
        subroute !== "edit" &&
        subroute !== "offline" &&
        subroute !== "online"
    )
        return null;
    return { link, username, subroute };
}

export function parseRoomPath(pathname: string): RoomRoute | null {
    if (!pathname.startsWith("/")) return null;
    try {
        return parseRoomSegments(
            pathname
                .replace(/\/$/, "")
                .slice(1)
                .split("/")
                .map(decodeURIComponent),
        );
    } catch {
        return null;
    }
}

export const getRoomSubroute = (pathname: string): RoomSubroute | undefined =>
    parseRoomPath(pathname)?.subroute;
