import { notFound, redirect } from "next/navigation";
import { getRoomRouteFromLink } from "@/lib/room/route-data";
import { isRoomAuthorized } from "@/lib/room/auth";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { getRoomPath, withRoomQuery, type RoomSubroute } from "@/lib/room/urls";
import type { RoomRequest } from "./user-route";

export async function requirePlaygroundRoute(
    { link, username, query }: RoomRequest,
    mode: Exclude<RoomSubroute, "edit">,
) {
    const requested = { id: link, link, ownerUsername: username };
    const backToDetails = () =>
        redirect(withRoomQuery(getRoomPath(requested), query));

    // Return visitors without a valid play token to the URL they supplied.
    // The redirect is identical for missing rooms and rooms they cannot play.
    const route = await getRoomRouteFromLink(link);
    if (!route || !(await isRoomAuthorized(route.id))) return backToDetails();

    const profile = await getRoomOwnerProfile(route.ownerId);
    if (
        username &&
        profile?.username !== username &&
        (route.visibility !== "public" || !profile?.username)
    )
        notFound();
    if (route.itemCount === 0) backToDetails();

    const address = {
        id: route.id,
        link: route.link,
        ownerUsername: profile?.username,
    };
    const canonical = getRoomPath(address, mode);
    if (canonical !== getRoomPath(requested, mode)) {
        redirect(withRoomQuery(canonical, query));
    }
    return {
        ...address,
        visibility: route.visibility as import("@/type").RoomVisibility,
    };
}
