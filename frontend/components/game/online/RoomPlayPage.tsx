import Client from "./Client";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import { getRoomOwnerProfile } from "@/lib/profile/public-profiles";
import { PROFILE_SETUP_PATH } from "@/lib/profile/setup-path";
import { parseETBClusterConfig } from "@/lib/room/clusterConfig";
import { getRoomPath } from "@/lib/room/urls";
import { requirePlaygroundRoute } from "@/lib/room/playground-route";
import type { RoomRequest } from "@/lib/room/user-route";

export default async function OnlinePlayPage(request: RoomRequest) {
    const address = await requirePlaygroundRoute(request, "online");

    const userId = await getUser();
    const profile = userId ? await getRoomOwnerProfile(userId) : null;
    if (userId && !profile) redirect(PROFILE_SETUP_PATH);

    const clusterServers = process.env.ETB_CLUSTER_CONFIG
        ? parseETBClusterConfig(process.env.ETB_CLUSTER_CONFIG).map(
              (server) => server.endpoint,
          )
        : [];

    return (
        <div className="contents" data-page-without-header>
            <Client
                clusterServers={clusterServers}
                roomId={address.id}
                backHref={getRoomPath(address)}
                visibility={address.visibility}
                accountDisplayName={profile?.display_name ?? null}
            />
        </div>
    );
}
