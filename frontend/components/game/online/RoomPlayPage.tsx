import Client from "./Client";
import { parseETBClusterConfig } from "@/lib/room/clusterConfig";
import { requirePlaygroundRoute } from "@/lib/room/playground-route";
import type { RoomRequest } from "@/lib/room/user-route";

export default async function OnlinePlayPage(request: RoomRequest) {
    const address = await requirePlaygroundRoute(request, "online");

    const clusterServers = process.env.ETB_CLUSTER_CONFIG
        ? parseETBClusterConfig(process.env.ETB_CLUSTER_CONFIG).map(
              (server) => server.endpoint,
          )
        : [];

    return (
        <div className="contents" data-page-without-header>
            <Client clusterServers={clusterServers} roomId={address.id} visibility={address.visibility} />
        </div>
    );
}
