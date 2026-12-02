import { redirect } from "next/navigation";
import Client from "./Client";
import { parseETBClusterConfig } from "@/lib/room/clusterConfig";
import { getPlaygroundRoomRoute } from "@/lib/room/playground";

export default async function OnlinePlayPage({
    params,
}: {
    params: Promise<{ link: string }>;
}) {
    const { link } = await params;
    const room = await getPlaygroundRoomRoute();
    if (!room) redirect("/" + link);

    const canonicalLink = room.link ?? room.id;
    if (link !== canonicalLink) {
        if (link === room.id) redirect("/" + canonicalLink + "/online");
        redirect("/" + link);
    }

    const clusterServers = process.env.ETB_CLUSTER_CONFIG
        ? parseETBClusterConfig(process.env.ETB_CLUSTER_CONFIG).map(
              (server) => server.endpoint,
          )
        : [];

    return (
        <Client
            clusterServers={clusterServers}
        />
    );
}
