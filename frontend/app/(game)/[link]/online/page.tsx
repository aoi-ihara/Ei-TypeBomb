import Client from "./Client";
import { parseETBClusterConfig } from "@/lib/room/clusterConfig";
import { requirePlaygroundRoute } from "../../playground-route";
import { readRoomRequest, type RoomPageProps } from "../../room-request";

export { generateMetadata } from "../../room-metadata";

export default async function OnlinePlayPage(props: RoomPageProps) {
    await requirePlaygroundRoute(await readRoomRequest(props), "online");

    const clusterServers = process.env.ETB_CLUSTER_CONFIG
        ? parseETBClusterConfig(process.env.ETB_CLUSTER_CONFIG).map(
              (server) => server.endpoint,
          )
        : [];

    return <Client clusterServers={clusterServers} />;
}
