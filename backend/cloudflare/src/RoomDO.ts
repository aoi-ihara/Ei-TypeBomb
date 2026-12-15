import {
    AuthDiagnosticError,
    isRetryableAuthFailure,
    isOperationalAuthDiagnostic,
    reportAuthDiagnostic,
} from "../../shared/authDiagnostics";
import { reportWorkerIncident } from "./lib/incidents";
import { recoveryFailure } from "../../shared/distributed/recovery";
import { DurableObject } from "cloudflare:workers";
import {
    applyGameEvent,
    canStart,
    nextGameDeadline,
    type GameEvent,
    DEFAULT_GAME_RULES as RULES,
} from "../../shared/game";
import { canDeleteRoom, disconnectDeadline } from "../../shared/session";
import { processLearningDiagnostic } from "../../shared/learningDiagnostic";
import { roomSnapshot } from "../../shared/protocol";
import { eventRateLimit } from "../../shared/rateLimits";
import { createKeyedRateLimit } from "../../shared/keyedRateLimit";
import {
    ClientError,
    isRequestId,
    parseClientEvent,
    requireRoomItems,
    validateAuthPayload,
} from "../../shared/validation";
import type { GameState, Room } from "../../shared/types";
import type { Env, Session } from "./types";
import { loadRoom } from "./lib/database";
import {
    requireRoomAccess,
    verifySignedRoomToken,
    verifyClientSessionToken,
} from "./lib/auth";
import { encodeWireMessage, parseWireMessage } from "./lib/wire";

import { clusterConfig } from "../../shared/distributed/control";
import { DistributedRoom } from "../../shared/distributed/runtime";
import { WorkerControl } from "./lib/cluster";
import type { Command } from "../../shared/distributed/types";

/**
 * One authoritative game per room. All connected sockets are hibernatable,
 * and durable game deadlines survive a Worker isolate restart.
 */
export class RoomDO extends DurableObject<Env> {
    private game: GameState | null = null;
    private distributed?: DistributedRoom;
    private control?: WorkerControl;
    private pendingLeaves: Record<string, number> = {};
    private queue: Promise<void> | null = null;
    private readonly pendingAuth = new Set<WebSocket>();
    private authAttempt = 0;
    // Only in-flight attempts can complete out of order. No fence needs to
    // survive when they have all finished or when the isolate is replaced.
    private readonly boundAuthAttempts = new Map<string, number>();
    private readonly accept = createKeyedRateLimit(
        (key) => eventRateLimit(key.slice(key.indexOf("|") + 1)),
        Date.now,
        { maxBuckets: 5_000, staleAfterMs: 60_000 },
    );

    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        if (clusterConfig(env, "websocket")) {
            this.control = new WorkerControl(env);
        }
        ctx.blockConcurrencyWhile(async () => {
            this.game = this.control
                ? null
                : ((await ctx.storage.get<GameState>("state")) ?? null);
            this.pendingLeaves =
                (await ctx.storage.get<Record<string, number>>(
                    "pendingLeaves",
                )) ?? {};
        });
        // WorkerSocket sends this exact JSON packet every 25 seconds.
        // Replying automatically avoids waking idle Durable Objects.
        ctx.setWebSocketAutoResponse(
            new WebSocketRequestResponsePair(
                '{"event":"ping"}',
                '{"event":"pong"}',
            ),
        );
    }

    async fetch(request: Request): Promise<Response> {
        const roomId = new URL(request.url).pathname.split("/")[2];
        if (!roomId || (this.game && this.game.room.id !== roomId)) {
            return new Response("Room mismatch", { status: 400 });
        }
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
            return new Response("Upgrade required", { status: 426 });
        }
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        const session: Session = {
            id: crypto.randomUUID(),
            roomId: null,
            targetRoomId: roomId,
        };
        session.connectionId = session.id;
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment(session);
        this.send(server, "connect", { id: session.id });
        this.send(server, "auth:request");
        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(
        ws: WebSocket,
        message: string | ArrayBuffer,
    ): Promise<void> {
        const packet = parseWireMessage(message);
        if (!packet) return;
        if (packet.event === "auth:response") {
            await this.authorizeSocket(ws, packet.data);
            return;
        }
        await this.enqueue(async () => {
            const session = this.session(ws);
            if (!session) return;
            if (!this.accept(`${session.id}|${packet.event}`)) return;
            try {
                await this.handle(ws, session, packet.event, packet.data);
            } catch (error) {
                this.sendEventError(ws, session, packet.event, error);
            }
        });
    }

    async webSocketClose(ws: WebSocket): Promise<void> {
        await this.enqueue(() => this.disconnect(ws));
    }

    async webSocketError(ws: WebSocket): Promise<void> {
        await this.enqueue(() => this.disconnect(ws));
        try {
            ws.close(1011, "Connection error");
        } catch {
            /* already closed */
        }
    }

    async alarm(): Promise<void> {
        await this.enqueue(async () => {
            if (this.control) {
                if (!this.distributed) {
                    // DO isolates can be evicted independently of their persisted
                    // alarms. Restore ownership/game state before advancing deadlines.
                    const roomId =
                        (await this.ctx.storage.get<string>(
                            "distributedRoomId",
                        )) ??
                        this.ctx
                            .getWebSockets()
                            .map((ws) => this.session(ws))
                            .find((session) => session?.roomId)?.roomId;
                    if (roomId) {
                        try {
                            await this.ensureDistributed(roomId);
                        } catch (error) {
                            // Do not discard a persisted deadline on transient
                            // peer unavailability; retry restoration later.
                            await this.ctx.storage.setAlarm(Date.now() + 1_000);
                            this.ctx.waitUntil(
                                reportWorkerIncident(
                                    this.env,
                                    "room_restore",
                                    error,
                                ),
                            );
                            console.error("Worker room restore failed", {
                                roomId,
                                error:
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                            });
                            return;
                        }
                    }
                }
                if (this.distributed) {
                    try {
                        await this.distributed.tick();
                    } catch (error) {
                        this.ctx.waitUntil(
                            reportWorkerIncident(
                                this.env,
                                "room_maintenance",
                                error,
                            ),
                        );
                        console.error("Worker room maintenance failed", {
                            roomId: this.game?.room.id,
                            error:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        });
                        this.distributed.dispose();
                    }
                    if (this.distributed.halted || this.distributed.deleted) {
                        this.distributed = undefined;
                        this.game = null;
                        for (const ws of this.ctx.getWebSockets())
                            try {
                                ws.close(1012, "Resolve current owner");
                            } catch {
                                /* closed */
                            }
                        await this.ctx.storage.delete("distributedRoomId");
                        await this.ctx.storage.deleteAlarm();
                        return;
                    }
                    this.game = this.distributed.state;
                    await this.scheduleNextAlarm();
                }
                return;
            }
            const now = Date.now();
            for (const [playerId, deadline] of Object.entries(
                this.pendingLeaves,
            )) {
                if (deadline > now) continue;
                delete this.pendingLeaves[playerId];
                if (
                    !this.ctx.getWebSockets().some((ws) => {
                        const active = this.session(ws);
                        return (
                            ws.readyState === WebSocket.OPEN &&
                            active?.roomId &&
                            active.id === playerId
                        );
                    }) &&
                    this.game
                ) {
                    await this.apply({
                        type: "room:leave",
                        playerId,
                        reason: "disconnect",
                    });
                }
            }
            await this.ctx.storage.put("pendingLeaves", this.pendingLeaves);
            const openSessions = this.ctx
                .getWebSockets()
                .filter(
                    (ws) =>
                        ws.readyState === WebSocket.OPEN &&
                        this.session(ws)?.roomId,
                ).length;
            if (
                this.game &&
                canDeleteRoom(
                    this.game.room,
                    openSessions + Object.keys(this.pendingLeaves).length,
                )
            ) {
                this.game = null;
                await this.ctx.storage.delete("state");
                await this.ctx.storage.deleteAlarm();
                return;
            }
            if (this.game) await this.apply({ type: "deadline" });
            await this.scheduleNextAlarm();
        });
    }

    private enqueue(task: () => Promise<void>): Promise<void> {
        const next = (this.queue ?? Promise.resolve()).then(task);
        const tail = next
            .catch((error) => {
                if (!(error instanceof ClientError))
                    this.ctx.waitUntil(
                        reportWorkerIncident(this.env, "room_task", error),
                    );
                console.error(
                    "Worker room task failed",
                    error instanceof Error ? error.name : "Unknown",
                );
            })
            .finally(() => {
                if (this.queue === tail) this.queue = null;
            });
        this.queue = tail;
        return next;
    }

    private session(ws: WebSocket): Session | null {
        const value: unknown = ws.deserializeAttachment();
        if (
            !value ||
            typeof value !== "object" ||
            !("id" in value) ||
            typeof value.id !== "string" ||
            !("roomId" in value)
        )
            return null;
        return value as Session;
    }

    private send(ws: WebSocket, event: string, data?: unknown): void {
        try {
            if (ws.readyState === WebSocket.OPEN)
                ws.send(encodeWireMessage(event, data));
        } catch {
            // Cloudflare closes broken sockets; websocketClose cleans up the room.
        }
    }

    private broadcast(event: string, data?: unknown): void {
        const packet = encodeWireMessage(event, data);
        for (const ws of this.ctx.getWebSockets()) {
            if (!this.session(ws)?.roomId || ws.readyState !== WebSocket.OPEN)
                continue;
            try {
                ws.send(packet);
            } catch {
                /* close callback performs cleanup */
            }
        }
    }

    private sendRoomInfo(): void {
        if (this.distributed) {
            if (!this.distributed.halted)
                this.broadcast("room:broadcast", this.distributed.snapshot());
        } else if (this.game)
            this.broadcast(
                "room:broadcast",
                roomSnapshot(this.game.room, this.game.revision),
            );
    }

    private recommendedIndex(playerId: string, room: Room): number | undefined {
        const ws = this.ctx
            .getWebSockets()
            .find((socket) => this.session(socket)?.id === playerId);
        const session = ws ? this.session(ws) : null;
        if (!session?.recommendedItemId) return undefined;
        // WebSocket attachments survive DO hibernation. Clear the consumed
        // suggestion there as well so stale words cannot repeat forever.
        const itemId = session.recommendedItemId;
        delete session.recommendedItemId;
        ws?.serializeAttachment(session);
        const index = room.items.findIndex((item) => item.id === itemId);
        return index < 0 ? undefined : index;
    }

    private async ensureDistributed(
        roomId: string,
        jwtToken?: string,
        expectedInstance?: string,
    ): Promise<void> {
        if (this.distributed) return;
        if (!this.control) throw new Error("Cluster disabled");
        const saved = await this.control.call("read", {
            roomId: roomId,
            expectedInstance,
        });
        // Fresh rooms may start on the first reachable certified tier.
        if (
            (!saved.ownership || saved.ownership.lifecycle === "DELETED") &&
            !jwtToken
        )
            throw new Error("Migration cannot load database settings");
        const initial =
            !saved.ownership || saved.ownership.lifecycle === "DELETED"
                ? await loadRoom(roomId, jwtToken!, this.env, (task) => this.ctx.waitUntil(task))
                : undefined;
        if (initial) requireRoomItems(initial);
        if (
            (!saved.ownership || saved.ownership.lifecycle === "DELETED") &&
            !initial
        )
            throw new ClientError("セット情報を取得できませんでした。");
        const game = new DistributedRoom(
            roomId,
            this.control,
            (result) => {
                this.game = result.state;
                for (const effect of result.effects)
                    if (
                        effect.type === "broadcast" &&
                        effect.packet.event !== "room:broadcast"
                    )
                        this.broadcast(effect.packet.event, effect.packet.data);
                this.broadcast("room:broadcast", game.snapshot());
            },
            Date.now,
            Math.random,
            (message, metadata) => {
                if (this.env.ETB_ONLINE_LEARNING_DIAGNOSTICS === "1")
                    console.log(`[GAME] ${message}`, JSON.stringify(metadata));
            },
        );
        await game.open(initial ?? undefined);
        // Persist the room identity before the first alarm fires so that
        // a fresh isolate can rehydrate without any connected clients.
        await this.ctx.storage.put("distributedRoomId", roomId);
        this.distributed = game;
        this.game = game.state;
    }
    /** Internal RPC: start the reconnect deadline even if no client returns. */
    async resumeMigration(roomId: string): Promise<void> {
        await this.enqueue(async () => {
            await this.ensureDistributed(roomId);
            await this.scheduleNextAlarm();
        });
    }

    /** Called only after the HTTP handler verifies both room and page JWTs. */
    async closePageSession(
        roomId: string,
        id: string,
        instance: string,
        connectionId: string,
    ): Promise<void> {
        await this.enqueue(async () => {
            if (!this.control) throw new Error("Cluster disabled");
            const saved = await this.control.call("read", {
                roomId,
                expectedInstance: instance,
            });
            if (
                saved.ownership?.instance !== instance ||
                saved.ownership.owner !== this.control.config.id
            )
                throw new Error("Room instance changed");
            if (saved.ownership.lifecycle === "DELETED") return;
            await this.ensureDistributed(roomId, undefined, instance);
            const live = this.ctx.getWebSockets().some((ws) => {
                const active = this.session(ws);
                return (
                    ws.readyState === WebSocket.OPEN &&
                    active?.id === id &&
                    active.connectionId === connectionId
                );
            });
            await this.distributed!.closeSession(
                id,
                instance,
                connectionId,
                live,
            );
            await this.scheduleNextAlarm();
        });
    }

    private sendEventError(
        ws: WebSocket,
        session: Session,
        event: string,
        error: unknown,
    ) {
        if (error instanceof AuthDiagnosticError) {
            if (isOperationalAuthDiagnostic(error))
                this.ctx.waitUntil(reportWorkerIncident(this.env, "room_auth", { code: error.diagnosticCode }, { outcome: "failed", retryable: isRetryableAuthFailure(error) }));
            const diagnostic = reportAuthDiagnostic(error, "worker", "socket");
            this.send(ws, "error", {
                message: "認証に失敗しました。セットに入り直してください。",
                retryable: isRetryableAuthFailure(error),
                ...diagnostic,
            });
            return;
        }
        if (!(error instanceof ClientError))
            this.ctx.waitUntil(reportWorkerIncident(this.env, "room_event", error, { outcome: "failed" }));
        console.error("Worker room event failed", {
            roomId: session.roomId,
            playerId: session.id,
            event,
            error: error instanceof Error ? error.message : String(error),
        });
        const text =
            error instanceof ClientError
                ? error.message
                : "認証またはセット処理に失敗しました。再度お試しください。";
        this.send(ws, "error", {
            message: text,
            ...recoveryFailure(error),
        });
    }

    private async authorizeSocket(ws: WebSocket, data: unknown): Promise<void> {
        const session = this.session(ws);
        if (
            !session ||
            ws.readyState !== WebSocket.OPEN ||
            this.pendingAuth.has(ws)
        )
            return;
        if (!this.accept(`${session.id}|auth:response`)) return;
        this.pendingAuth.add(ws);
        const attempt = ++this.authAttempt;
        try {
            if (
                !data ||
                typeof data !== "object" ||
                !("jwtToken" in data) ||
                !data.jwtToken
            )
                throw new AuthDiagnosticError("room_token", "JWT_MISSING");
            const response = validateAuthPayload(data);
            const roomId = await verifySignedRoomToken(
                response.jwtToken,
                this.env,
            );
            if (session.targetRoomId !== roomId)
                throw new AuthDiagnosticError(
                    "room_token",
                    "JWT_INVALID_CLAIMS",
                );
            if (this.control && !response.sessionToken)
                throw new AuthDiagnosticError("session_token", "JWT_MISSING");
            const stableId = response.sessionToken
                ? await verifyClientSessionToken(
                      response.sessionToken,
                      roomId,
                      this.env,
                  )
                : session.id;
            // Check database access outside the mutation queue so a slow lookup
            // cannot delay other sockets' heartbeats and game commands.
            await requireRoomAccess(roomId, response.jwtToken, this.env);
            let queuedBehindWork = this.queue !== null;
            let standaloneRoom: GameState | undefined;
            for (;;) {
                let shouldRecheckOutside = false;
                await this.enqueue(async () => {
                    const current = this.session(ws);
                    if (
                        !current ||
                        ws.readyState !== WebSocket.OPEN ||
                        current.connectionId !== session.connectionId
                    )
                        return;
                    try {
                        if (
                            (this.boundAuthAttempts.get(stableId) ?? 0) >
                            attempt
                        )
                            throw new ClientError("新しい接続で認証済みです。");
                        const needsDistributedRoom =
                            !!this.control && !this.distributed;
                        const previousStandaloneRoom = standaloneRoom;
                        standaloneRoom = await this.prepareAuthorizedSession(
                            current,
                            roomId,
                            stableId,
                            response,
                            standaloneRoom,
                        );
                        const loadedStandaloneRoom =
                            standaloneRoom !== undefined &&
                            standaloneRoom !== previousStandaloneRoom;
                        if (
                            queuedBehindWork ||
                            needsDistributedRoom ||
                            loadedStandaloneRoom
                        ) {
                            // Recheck outside the mutation queue so slow DB lookups
                            // do not block heartbeats/game commands.
                            shouldRecheckOutside = true;
                            return;
                        }
                        await this.completeAuthorizedSession(
                            ws,
                            current,
                            roomId,
                            stableId,
                            response,
                            attempt,
                            standaloneRoom,
                        );
                    } catch (error) {
                        this.sendEventError(
                            ws,
                            current,
                            "auth:response",
                            error,
                        );
                    }
                });
                if (!shouldRecheckOutside) break;
                await requireRoomAccess(roomId, response.jwtToken, this.env);
                if (ws.readyState !== WebSocket.OPEN) return;
                // Re-enter the queue. If work arrived while checking access,
                // loop again so we recheck before binding.
                queuedBehindWork = this.queue !== null;
                if (queuedBehindWork) standaloneRoom = undefined;
            }
        } catch (error) {
            this.sendEventError(ws, session, "auth:response", error);
        } finally {
            this.pendingAuth.delete(ws);
            if (!this.pendingAuth.size) this.boundAuthAttempts.clear();
        }
    }

    private async prepareAuthorizedSession(
        session: Session,
        authenticatedRoomId: string,
        stableId: string,
        response: ReturnType<typeof validateAuthPayload>,
        standaloneRoom?: GameState,
    ): Promise<GameState | undefined> {
        // A valid token must authorize exactly the URL-selected room.
        const previousRoomId = this.game?.room.id;
        if (
            session.targetRoomId !== authenticatedRoomId ||
            (previousRoomId && previousRoomId !== authenticatedRoomId)
        ) {
            throw new ClientError("認証されたセットが接続先と一致しません。");
        }
        if (session.roomId && session.id !== stableId)
            throw new ClientError(
                "接続済みセッションの認証情報は変更できません。",
            );
        if (this.control && !this.distributed) {
            await this.ensureDistributed(
                authenticatedRoomId,
                response.jwtToken,
                response.expectedInstance,
            );
            // Checkpoint maintenance belongs to the runtime even if this
            // socket closes or loses access before completing admission.
            await this.scheduleNextAlarm();
        }
        if (this.game) return undefined;
        if (standaloneRoom) return standaloneRoom;
        // Keep standalone settings local to the attempt until the socket binds.
        const room = await loadRoom(
            authenticatedRoomId,
            response.jwtToken,
            this.env,
            (task) => this.ctx.waitUntil(task),
        );
        if (!room) throw new ClientError("セット情報を取得できませんでした。");
        requireRoomItems(room);
        return { room, revision: 0 };
    }

    private async completeAuthorizedSession(
        ws: WebSocket,
        session: Session,
        authenticatedRoomId: string,
        stableId: string,
        response: ReturnType<typeof validateAuthPayload>,
        attempt: number,
        standaloneRoom?: GameState,
    ): Promise<void> {
        if (ws.readyState !== WebSocket.OPEN) return;
        if ((this.boundAuthAttempts.get(stableId) ?? 0) > attempt)
            throw new ClientError("新しい接続で認証済みです。");
        session.id = stableId;
        session.roomId = authenticatedRoomId;
        session.displayName = response.displayName;
        ws.serializeAttachment(session);
        this.boundAuthAttempts.set(stableId, attempt);
        if (standaloneRoom) {
            await this.ctx.storage.put("state", standaloneRoom);
            this.game = standaloneRoom;
        }
        for (const other of this.ctx.getWebSockets()) {
            if (other === ws) continue;
            const previous = this.session(other);
            if (
                previous?.roomId === authenticatedRoomId &&
                previous.id === stableId &&
                other.readyState === WebSocket.OPEN
            )
                other.close(4000, "Session replaced");
        }
        delete this.pendingLeaves[stableId];
        await this.ctx.storage.put("pendingLeaves", this.pendingLeaves);
        await this.scheduleNextAlarm();
        if (this.distributed) {
            await this.distributed.connect(stableId, session.connectionId);
            this.game = this.distributed.state;
            await this.scheduleNextAlarm();
        }
        this.send(ws, "auth:session", { id: stableId });
        this.sendRoomInfo();
    }

    private async handle(
        ws: WebSocket,
        session: Session,
        event: string,
        data: unknown,
    ): Promise<void> {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (event === "ping") {
            this.send(ws, "pong");
            return;
        }
        if (event === "health:ping") {
            if (isRequestId(data)) this.send(ws, "health:pong", data);
            return;
        }
        if (!session.roomId || !this.game) return;
        if (event === "learning:diagnostic") {
            const result = processLearningDiagnostic(
                data,
                this.game.room,
                session.id,
                session.diagnosticAttempt ?? null,
                this.env.ETB_ONLINE_LEARNING_DIAGNOSTICS === "1",
            );
            if (result.registered !== (session.diagnosticAttempt ?? null)) {
                session.diagnosticAttempt = result.registered;
                ws.serializeAttachment(session);
            }
            if (result.fields)
                console.log(
                    "[GAME] online learning diagnostic",
                    JSON.stringify({
                        roomId: session.roomId,
                        playerId: session.id,
                        ...result.fields,
                    }),
                );
            return;
        }
        if (event === "cluster:ping" && this.distributed) {
            if (
                !this.distributed.halted &&
                this.distributed.checkpoint.ownership.owner ===
                    this.control?.config.id
            )
                this.send(ws, "cluster:pong");
            return;
        }
        if (event === "game:command" && this.distributed) {
            const command = data as Command;
            if (!command || typeof command !== "object" || !command.event)
                return;
            if (command.event.type === "room:join")
                command.event.player = {
                    id: session.id,
                    displayName: session.displayName,
                };
            try {
                const status = await this.distributed.command(
                    command,
                    session.id,
                );
                this.sendRoomInfo();
                this.send(ws, "command:ack", { id: command.id, status });
            } catch (error) {
                if (!(error instanceof ClientError))
                    this.ctx.waitUntil(reportWorkerIncident(this.env, "room_command", error, { outcome: this.distributed.halted ? "fatal" : "failed" }));
                console.error("Worker command failed", {
                    roomId: session.roomId,
                    playerId: session.id,
                    error:
                        error instanceof Error ? error.message : String(error),
                });
                if (this.distributed.halted) this.send(ws, "cluster:paused");
                else
                    this.send(ws, "command:ack", {
                        id: command.id,
                        status: "rejected",
                    });
            }
            await this.scheduleNextAlarm();
            return;
        }
        if (event === "room:leave") {
            // Treat explicit leave separately from transient WebSocket loss:
            // never queue it behind a gameplay command or reconnection grace.
            // session.id is the verified authenticated identity, not client data.
            if (this.distributed) {
                await this.distributed.leave(session.id);
                this.game = this.distributed.state;
            } else {
                await this.apply({
                    type: "room:leave",
                    playerId: session.id,
                    reason: "room_leave",
                });
            }
            this.sendRoomInfo();
            await this.scheduleNextAlarm();
            // Acknowledge only after the authoritative change is committed.
            // An absent ACK means the client can safely retry on the next
            // authenticated owner, using its stable intent ID.
            const requestId =
                data &&
                typeof data === "object" &&
                "requestId" in data &&
                isRequestId(data.requestId)
                    ? data.requestId
                    : undefined;
            if (requestId) this.send(ws, "room:leave:ack", { requestId });
            return;
        }
        if (
            this.distributed &&
            ["room:join", "game:start", "word:success"].includes(event)
        )
            return;
        if (event === "item:recommend") {
            const parsed = parseClientEvent(event, data);
            if (!parsed || parsed.event !== "item:recommend") return;
            if (
                !this.game.room.users.some((player) => player.id === session.id)
            )
                return;
            if (
                !this.game.room.items.some(
                    (item) => item.id === parsed.data.itemId,
                )
            )
                return;
            this.distributed?.recommend(session.id, parsed.data.itemId);
            session.recommendedItemId = parsed.data.itemId;
            ws.serializeAttachment(session);
            return;
        }
        if (event === "currentInput") {
            const valid =
                typeof data === "string" ||
                (data !== null &&
                    typeof data === "object" &&
                    "input" in data &&
                    typeof data.input === "string" &&
                    data.input.length <= 4096);
            if (valid)
                await this.apply({
                    type: "currentInput",
                    playerId: session.id,
                    input: data,
                });
            return;
        }
        const parsed = parseClientEvent(event, data);
        if (!parsed) return;
        switch (parsed.event) {
            case "room:join":
                await this.apply({
                    type: "room:join",
                    player: {
                        id: session.id,
                        displayName: session.displayName,
                    },
                });
                break;
            case "game:start":
                if (canStart(this.game, session.id, RULES)) {
                    await this.apply({
                        type: "game:start",
                        playerId: session.id,
                        gameId: crypto.randomUUID(),
                        gameDuration: this.game.room.gameDuration,
                    });
                }
                break;
            case "word:success":
                await this.apply({
                    type: "word:success",
                    playerId: session.id,
                    submission: parsed.data,
                });
                break;
            case "hint:update":
                await this.apply({
                    type: "hint:update",
                    playerId: session.id,
                    length: parsed.data.length,
                });
                break;
        }
    }

    private async apply(event: GameEvent): Promise<void> {
        if (this.distributed) {
            await this.distributed.apply(event);
            this.game = this.distributed.state;
            await this.scheduleNextAlarm();
            return;
        }
        if (!this.game) return;
        const previous = this.game;
        const before = nextGameDeadline(previous);
        const result = applyGameEvent(previous, event, {
            now: Date.now(),
            random: Math.random,
            rules: RULES,
            chooseItemIndex: (id, room) => this.recommendedIndex(id, room),
        });
        if (result.state === previous && result.effects.length === 0) return;
        this.game = result.state;
        // Text input is ephemeral, and a write per keystroke would exhaust the
        // free-tier storage budget. It is broadcast immediately instead.
        if (event.type !== "currentInput")
            await this.ctx.storage.put("state", this.game);
        const after = nextGameDeadline(this.game);
        if (before !== after) await this.scheduleNextAlarm();
        for (const effect of result.effects) {
            if (effect.type === "broadcast") {
                this.broadcast(effect.packet.event, effect.packet.data);
            } else if (effect.activity.event !== "word_passed") {
                console.log(
                    "Room activity",
                    effect.activity.event,
                    this.game.room.id,
                );
            }
        }
    }

    private async scheduleNextAlarm(): Promise<void> {
        if (this.control) {
            if (
                this.distributed &&
                !this.distributed.halted &&
                !this.distributed.deleted
            )
                await this.ctx.storage.setAlarm(
                    Math.max(
                        Date.now() + 1,
                        Math.min(
                            this.distributed.inputFlushAt ?? Date.now() + 1_000,
                            ...(this.distributed.checkpoint.value?.resumeUntil
                                ? []
                                : [
                                      nextGameDeadline(
                                          this.distributed.state,
                                      ) ?? Infinity,
                                  ]),
                        ),
                    ),
                );
            return;
        }
        const deadlines = [
            ...(this.game ? [nextGameDeadline(this.game)] : []),
            ...Object.values(this.pendingLeaves),
        ].filter(
            (value): value is number =>
                typeof value === "number" && Number.isFinite(value),
        );
        if (!deadlines.length) await this.ctx.storage.deleteAlarm();
        else
            await this.ctx.storage.setAlarm(
                Math.max(Date.now() + 1, Math.min(...deadlines)),
            );
    }

    private async disconnect(ws: WebSocket): Promise<void> {
        const session = this.session(ws);
        if (!session?.roomId) return;
        // A new socket may already have authenticated as the same tab.
        const replacement = this.ctx.getWebSockets().some((other) => {
            if (other === ws || other.readyState !== WebSocket.OPEN)
                return false;
            const active = this.session(other);
            return (
                active?.roomId === session.roomId && active.id === session.id
            );
        });
        if (replacement) return;
        if (this.distributed) {
            // Remove lobby seats immediately, but preserve Workers' default
            // 20-second reconnect grace during active matches.
            await this.distributed.disconnect(
                session.id,
                "lobby",
                undefined,
                undefined,
                session.connectionId,
            );
            await this.scheduleNextAlarm();
            return;
        }
        if (this.game && !this.game.room.isStart) {
            // Remove lobby participants immediately; keep the room only
            // if a spectator or another socket remains.
            delete this.pendingLeaves[session.id];
            await this.ctx.storage.put("pendingLeaves", this.pendingLeaves);
            await this.apply({
                type: "room:leave",
                playerId: session.id,
                reason: "disconnect",
            });
            const openSessions = this.ctx
                .getWebSockets()
                .filter(
                    (other) =>
                        other !== ws &&
                        other.readyState === WebSocket.OPEN &&
                        this.session(other)?.roomId,
                ).length;
            if (
                canDeleteRoom(
                    this.game!.room,
                    openSessions + Object.keys(this.pendingLeaves).length,
                )
            ) {
                this.game = null;
                await this.ctx.storage.delete("state");
                await this.ctx.storage.deleteAlarm();
            } else {
                await this.scheduleNextAlarm();
            }
            return;
        }
        // A disconnected player in a running match is allowed to recover
        // before standalone Workers process a game-canceling room:leave.
        if (!this.game) return;
        this.pendingLeaves[session.id] = disconnectDeadline(
            this.game.room,
            session.id,
            Date.now(),
            undefined,
            this.pendingLeaves[session.id],
        );
        await this.ctx.storage.put("pendingLeaves", this.pendingLeaves);
        await this.scheduleNextAlarm();
    }
}
