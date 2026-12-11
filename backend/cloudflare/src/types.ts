import type { RoomDO } from "./RoomDO";
import type { ClusterDO, ReplicaDO } from "./ClusterDO";
export interface Env {
    NEXT_PUBLIC_POSTHOG_KEY?: string;
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?: string;
    POSTHOG_HOST?: string;
    NEXT_PUBLIC_POSTHOG_HOST?: string;
    ETB_DEPLOYMENT_ENVIRONMENT?: string;
    CLUSTER: DurableObjectNamespace<ClusterDO>;
    REPLICAS: DurableObjectNamespace<ReplicaDO>;
    CLUSTER_DRAINING?: string;
    ROOMS: DurableObjectNamespace<RoomDO>;
    ETB_CLUSTER_CONFIG?: string;
    ETB_ONLINE_LEARNING_DIAGNOSTICS?: string;
    JWT_KEY_ID?: string;
    JWT_PUBLIC_KEY: string;
    NEXT_PUBLIC_SUPABASE_URL: string;
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: string;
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
