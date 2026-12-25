import { ClientError } from "../../shared/validation";
import {
    AuthDiagnosticError,
    isOperationalAuthDiagnostic,
    isRetryableAuthFailure,
    reportAuthDiagnostic,
} from "../../shared/authDiagnostics";
import { reportWorkerIncident } from "./lib/incidents";
import { parsePageExit } from "../../shared/distributed/pageExit";
import {
    recoveryFailure,
    transientRecoveryFailure,
} from "../../shared/distributed/recovery";
import { readLimitedBody } from "../../shared/distributed/replication";
import type { Env } from "./types";
import { clusterConfig } from "../../shared/distributed/control";
import { parseServerTopology } from "../../shared/topology";
// Preserve the existing production Durable Object class namespace.
// Preview deployments continue to use RoomDO directly.
export { RoomDO, RoomDO as GameRoom } from "./RoomDO";
export { ClusterDO, ReplicaDO } from "./ClusterDO";
import { WorkerControl } from "./lib/cluster";
import { clusterObjectName, roomObjectName } from "./lib/namespace";

const ROOM_ID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default {
    async scheduled(_event: ScheduledController, env: Env): Promise<void> {
        try {
            if (clusterConfig(env, "websocket"))
                await new WorkerControl(env).register();
        } catch (error) {
            await reportWorkerIncident(env, "scheduled_registration", error);
            throw error;
        }
    },
    async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
        const url = new URL(request.url);
        const topology = parseServerTopology(env, "websocket");
        if (url.pathname === "/health") {
            if (request.method !== "GET")
                return new Response(null, { status: 405 });
            return Response.json(
                { ok: true, role: topology.role },
                {
                    headers: {
                        "Access-Control-Allow-Origin": "*",
                        "Cache-Control": "no-store",
                    },
                },
            );
        }
        if (
            url.pathname === "/cluster/ws" ||
            url.pathname === "/cluster/identity"
        )
            return env.CLUSTER.get(
                env.CLUSTER.idFromName(await clusterObjectName(env)),
            ).fetch(request);
        if (
            url.pathname === "/cluster/route" ||
            url.pathname === "/cluster/report" ||
            url.pathname === "/cluster/leave"
        ) {
            const cors = {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "content-type",
                "Access-Control-Allow-Methods": "POST",
            };
            if (request.method === "OPTIONS")
                return new Response(null, { status: 204, headers: cors });
            try {
                if (!clusterConfig(env, "websocket"))
                    return new Response(null, { status: 404, headers: cors });
                if (
                    request.method !== "POST" ||
                    Number(request.headers.get("Content-Length") ?? 0) > 8192
                )
                    return new Response(null, { status: 400, headers: cors });
                const {
                    verifyRoomToken,
                    verifySignedRoomToken,
                    verifyClientSessionToken,
                } = await import("./lib/auth");
                const body = await readLimitedBody(request, 8192);
                if (body.length > 8192)
                    return new Response(null, { status: 413, headers: cors });
                const data = JSON.parse(body);
                if (url.pathname.endsWith("leave")) {
                    const exit = parsePageExit(data);
                    const roomId = await verifySignedRoomToken(
                        exit.jwtToken,
                        env,
                    );
                    const id = await verifyClientSessionToken(
                        exit.sessionToken,
                        roomId,
                        env,
                    );
                    await env.ROOMS.get(
                        env.ROOMS.idFromName(await roomObjectName(env, roomId)),
                    ).closePageSession(
                        roomId,
                        id,
                        exit.expectedInstance,
                        exit.connectionId,
                    );
                    return new Response(null, { status: 204, headers: cors });
                }
                const roomId = await verifyRoomToken(data.jwtToken, env);
                const report = url.pathname.endsWith("report");
                if (data.roomId && data.roomId !== roomId)
                    throw new AuthDiagnosticError(
                        "room_token",
                        "JWT_INVALID_CLAIMS",
                    );
                if (report) {
                    await verifyClientSessionToken(
                        data.sessionToken,
                        roomId,
                        env,
                    );
                    if (data.failure !== true)
                        throw new ClientError("Missing report");
                }
                const control = new WorkerControl(env);
                const result = await control.call(report ? "report" : "read", {
                    roomId,
                    expectedInstance: data.expectedInstance,
                    owner: data.owner,
                    revision: data.revision,
                });
                if (
                    report &&
                    result.ownership?.owner === control.config.id &&
                    result.ownership.lifecycle === "MIGRATING"
                )
                    await env.ROOMS.get(
                        env.ROOMS.idFromName(await roomObjectName(env, roomId)),
                    ).resumeMigration(roomId);
                return Response.json(
                    { ownership: result.ownership, servers: result.servers },
                    { headers: cors },
                );
            } catch (error) {
                if (error instanceof AuthDiagnosticError) {
                    if (isOperationalAuthDiagnostic(error)) {
                        const report = reportWorkerIncident(env, "cluster_auth", { code: error.diagnosticCode }, { outcome: "failed", retryable: isRetryableAuthFailure(error) });
                        if (ctx) ctx.waitUntil(report);
                        else void report;
                    }
                    const operation = url.pathname.endsWith("leave")
                        ? "leave"
                        : url.pathname.endsWith("report")
                          ? "report"
                          : "route";
                    const diagnostic = reportAuthDiagnostic(
                        error,
                        "worker",
                        operation,
                    );
                    return Response.json(diagnostic, {
                        status: 503,
                        headers: cors,
                    });
                }
                // Diagnose failed promotion/peer lookups in Worker logs without
                // exposing cluster internals or secrets to unauthenticated clients.
                console.error(
                    `Cluster ${url.pathname} failed:`,
                    error instanceof Error ? error.message : "Unknown error",
                );
                const failure = recoveryFailure(error);
                const transient = transientRecoveryFailure(error);
                if (!transient && !(error instanceof ClientError) && !(error instanceof SyntaxError)) {
                    const report = reportWorkerIncident(env, url.pathname.endsWith("leave") ? "cluster_leave" : url.pathname.endsWith("report") ? "cluster_report" : "cluster_route", failure ? { code: failure.code } : error, { outcome: failure ? "fatal" : "failed", retryable: !failure });
                    if (ctx) ctx.waitUntil(report);
                    else void report;
                }
                return failure
                    ? Response.json(failure, { status: 409, headers: cors })
                    : transient
                      ? Response.json(transient, { status: 503, headers: cors })
                      : new Response(null, { status: 503, headers: cors });
            }
        }
        const match = /^\/ws\/([^/]+)$/.exec(url.pathname);
        if (!match || (match[1] !== "health" && !ROOM_ID.test(match[1]))) {
            return new Response("Not found", { status: 404 });
        }
        if (
            request.method !== "GET" ||
            request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
        ) {
            return new Response("WebSocket upgrade required", { status: 426 });
        }
        if (env.ALLOWED_ORIGINS) {
            const allowed = env.ALLOWED_ORIGINS.split(",").map((value) =>
                value.trim(),
            );
            const origin = request.headers.get("Origin");
            if (!origin || !allowed.includes(origin)) {
                return new Response("Origin not allowed", { status: 403 });
            }
        }
        const id = env.ROOMS.idFromName(
            await roomObjectName(env, match[1].toLowerCase()),
        );
        return env.ROOMS.get(id).fetch(request);
    },
};
