import { notFound } from "next/navigation";
import {
    getProfileUsername,
    parseRoomSegments,
    type RoomQuery,
    type RoomRoute,
    type RoomSubroute,
} from "./urls";

type UserParams = { username: string; link?: string };
export type UserRouteProps = {
    params: Promise<UserParams>;
    searchParams: Promise<RoomQuery>;
};
export type UserRoomRouteProps = {
    params: Promise<{ username: string; link: string }>;
    searchParams: Promise<RoomQuery>;
};
export type RoomRequest = Pick<RoomRoute, "link" | "username"> & {
    query: RoomQuery;
};

function decodePageSegment(value: string) {
    try {
        return decodeURIComponent(value);
    } catch {
        notFound();
    }
}

export function readUserRoute(
    params: UserParams,
    source: "page" | "metadata",
    subroute?: RoomSubroute,
) {
    // Next 16.4 re-encodes page params for the App Router tree. Metadata
    // receives the already-decoded route match. Decode each segment once.
    const segments =
        params.link === undefined
            ? [params.username]
            : [params.username, params.link];
    if (source === "page") {
        for (let i = 0; i < segments.length; i++)
            segments[i] = decodePageSegment(segments[i]);
    }
    if (subroute) segments.push(subroute);

    if (segments.length === 1 && segments[0].startsWith("@")) {
        const username = getProfileUsername(segments[0]);
        if (!username) notFound();
        return { kind: "profile", username } as const;
    }

    const room = parseRoomSegments(segments);
    if (!room) notFound();
    return { kind: "room", ...room } as const;
}

export function readUserRoomRoute(
    params: Awaited<UserRoomRouteProps["params"]>,
    source: "page" | "metadata",
    subroute?: RoomSubroute,
) {
    const route = readUserRoute(params, source, subroute);
    if (route.kind !== "room") notFound();
    return route;
}
