import type { RoomDO } from "./RoomDO";
import type { ClusterDO, ReplicaDO } from "./ClusterDO";
export interface Env {
    NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE?: string;
    NEXT_PUBLIC_ETB_API_POSTHOG_URL?: string;
    ETB_DEPLOYMENT_ENVIRONMENT?: string;
    CLUSTER: DurableObjectNamespace<ClusterDO>;
    REPLICAS: DurableObjectNamespace<ReplicaDO>;
    CLUSTER_DRAINING?: string;
    ROOMS: DurableObjectNamespace<RoomDO>;
    ETB_GAME_CONFIG?: string;
    ETB_ONLINE_LEARNING_DIAGNOSTICS?: string;
    JWT_KEY_ID?: string;
    ETB_GAME_JWT_PUBLIC: string;
    NEXT_PUBLIC_ETB_API_SUPABASE_URL: string;
    NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE: string;
    // Optional comma-separated list of browser origins allowed to connect.
    ALLOWED_ORIGINS?: string;
    SERVER_PUBLIC_URL?: string;
}

export type Session = {
    id: string;
    connectionId?: string;
    roomId: string | null;
    targetRoomId: string;
    displayName?: string;
    recommendedItemId?: string;
    diagnosticAttempt?: { key: string; itemId: string } | null;
};
