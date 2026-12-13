import { Identity, digest, readStatement, type Member } from "./identity";
import { attachLink, type ClusterSocket, type PeerLink } from "./link";
import type { Control, ControlResult, Checkpoint, DurableRoom } from "./types";
import { difference, applyDifference } from "./replication";
import { canDeleteRoom } from "../session";
import { compareRoomVersion } from "./version";

export type VotedCheckpoint = Checkpoint & {
    voters: Member[];
    hash: string;
    decision?: string;
};
export type VoteRecord = {
    committed?: VotedCheckpoint;
    mirror?: VotedCheckpoint;
    pending?: Proposal;
    promised: number;
    candidate: string;
    contact: number;
};
type Proposal = {
    checkpoint: VotedCheckpoint;
    mode: "init" | "commit" | "elect";
    statement: string;
    proof?: string; // Read-only compatibility for previously persisted proposals.
    base?: VotedCheckpoint;
    baseHash?: string;
    delta?: ReturnType<typeof difference>;
    path?: string[];
};
export type PeerStorage = {
    load(room: string): Promise<VoteRecord | undefined>;
    save(room: string, record: VoteRecord): Promise<void>;
    registry?(members: Member[]): Promise<void>;
    members(): Member[];
    close(): void;
};
export type PeerObservation = {
    connected: boolean;
    rttMs?: number;
    lastContactAt?: number;
    contactFailed?: boolean;
    lastReplication?: { at: number; ok: boolean };
};

export class PeerControl implements Control {
    readonly links = new Map<string, PeerLink>();
    readonly members = new Map<string, Member>();
    // Observations are local, bounded by configured peers, and never affect voting.
    private readonly observations = new WeakMap<
        PeerLink,
        {
            contact?: {
                sequence: number;
                at: number;
                ms?: number;
                failed: boolean;
            };
            replication?: { sequence: number; at: number; ok: boolean };
        }
    >();
    private observationSequence = 0;

    observePeer(id: string): PeerObservation {
        const link = this.links.get(id);
        const value = link && this.observations.get(link);
        return {
            connected: Boolean(link),
            rttMs: value?.contact?.ms,
            lastContactAt: value?.contact?.at,
            contactFailed: value?.contact?.failed,
            lastReplication: value?.replication && {
                at: value.replication.at,
                ok: value.replication.ok,
            },
        };
    }

    private async observedCall(
        link: PeerLink,
        op: string,
        args: Record<string, unknown>,
    ): Promise<any> {
        const sequence = ++this.observationSequence;
        const started = performance.now();
        let value = this.observations.get(link);
        if (!value) {
            value = {};
            this.observations.set(link, value);
        }
        const record = (ok: boolean) => {
            const at = Date.now();
            if (
                op === "register" &&
                (!value.contact || sequence > value.contact.sequence)
            )
                value.contact = {
                    sequence,
                    at,
                    ms: ok ? performance.now() - started : undefined,
                    failed: !ok,
                };
            if (
                (op === "install" || op === "mirror") &&
                (!value.replication || sequence > value.replication.sequence)
            )
                value.replication = { sequence, at, ok };
        };
        try {
            const result = await link.call(op, args);
            record(true);
            return result;
        } catch (error) {
            record(false);
            throw error;
        }
    }
    private records = new Map<string, VoteRecord>();
    private loading = new Map<string, Promise<VoteRecord>>();
    private mirrors = new Map<string, VotedCheckpoint>();
    private queues = new Map<string, Promise<unknown>>();
    private connecting = new Map<string, Promise<PeerLink>>();
    draining = false;
    constructor(
        readonly identity: Identity,
        readonly config: {
            id: string;
            parent: string | null;
            primary: string;
            transport: "socket.io" | "websocket";
        },
        private readonly dial: (url: string) => Promise<ClusterSocket>,
        private readonly storage?: PeerStorage,
    ) {
        if (
            identity.member.roster[0] !== config.primary ||
            identity.member.id !== config.id ||
            identity.member.parent !== config.parent ||
            identity.member.transport !== config.transport ||
            (identity.member.depth === 0) !== (config.id === config.primary)
        )
            throw new Error("Declaration/topology mismatch");
        this.members.set(config.id, identity.member);
    }
    private async serial<T>(room: string, task: () => Promise<T>): Promise<T> {
        const next = (this.queues.get(room) ?? Promise.resolve()).then(task);
        this.queues.set(
            room,
            next.catch(() => {}),
        );
        return next;
    }
    private async record(room: string): Promise<VoteRecord> {
        const existing = this.records.get(room);
        if (existing) return existing;
        let loading = this.loading.get(room);
        if (!loading) {
            loading = (async () => {
                const value = (await this.storage?.load(room)) ?? {
                    promised: 0,
                    candidate: "",
                    contact: 0,
                };
                this.records.set(room, value);
                if (value.mirror) this.mirrors.set(room, value.mirror);
                return value;
            })().finally(() => this.loading.delete(room));
            this.loading.set(room, loading);
        }
        await loading;
        return this.records.get(room)!;
    }
    private async store(room: string, value: VoteRecord) {
        await this.storage?.save(room, structuredClone(value));
        this.records.set(room, value);
    }
    accept(socket: ClusterSocket, expected?: string) {
        return attachLink(
            socket,
            this.identity,
            expected,
            (member, op, args) => this.dispatch(member, op, args),
            (link) => {
                if (link.member.roster[0] !== this.config.primary) {
                    link.close();
                    return;
                }
                const old = this.links.get(link.member.id);
                const preferred = expected
                    ? this.identity.member.depth > link.member.depth
                    : this.identity.member.depth < link.member.depth;
                if (old && !preferred) {
                    link.close();
                    return;
                }
                this.links.set(link.member.id, link);
                this.members.set(link.member.id, link.member);
                if (old && old !== link) old.close();
            },
            (link) => {
                if (this.links.get(link.member.id) === link)
                    this.links.delete(link.member.id);
            },
        );
    }
    async connect(id: string): Promise<PeerLink> {
        const existing = this.links.get(id);
        if (existing) return existing;
        let pending = this.connecting.get(id);
        if (!pending) {
            pending = this.dial(id)
                .then((socket) => this.accept(socket, id))
                .then((link) => this.links.get(id) ?? link)
                .finally(() => this.connecting.delete(id));
            this.connecting.set(id, pending);
        }
        return pending;
    }
    private async rpc(
        id: string,
        op: string,
        args: Record<string, unknown>,
    ): Promise<any> {
        if (id === this.config.id)
            return this.dispatch(this.identity.member, op, args);
        const link = await this.connect(id);
        return op === "register" || op === "install" || op === "mirror"
            ? this.observedCall(link, op, args)
            : link.call(op, args);
    }
    async register() {
        await Promise.allSettled(
            this.identity.member.roster
                .filter((id) => id !== this.config.id)
                .map((id) => this.connect(id)),
        );
        if (this.config.parent) {
            try {
                const response = await this.rpc(
                    this.config.parent,
                    "register",
                    { members: [...this.members.values()] },
                );
                await this.merge(response.members);
            } catch {
                /* A failed parent never erases the saved registry. */
            }
        }
        const entries = [...this.members.values()];
        await Promise.allSettled(
            [...this.links.values()].map((link) =>
                this.observedCall(link, "register", { members: entries }),
            ),
        );
        return { servers: this.servers() } as ControlResult;
    }
    private async merge(entries: Member[]) {
        if (!Array.isArray(entries) || entries.length > 1000)
            throw new Error("Invalid registry");
        for (const entry of entries) {
            const member = await this.identity.inspectPeer(
                entry.declaration ?? entry.certificate!,
                entry.boot,
            );
            if (member.roster[0] !== this.config.primary)
                throw new Error("Registry member belongs to another cluster");
            if (member.id === this.config.id) continue;
            const connected = this.links.get(member.id);
            if (connected && connected.member.boot !== member.boot) continue;
            const conflict = [...this.members.values()].find(
                (other) =>
                    other.depth === member.depth && other.id !== member.id,
            );
            if (conflict) throw new Error("Conflicting priority declaration");
            this.members.set(member.id, { ...member, seen: Date.now() });
        }
        await this.storage?.registry?.([...this.members.values()]);
    }
    async restoreRegistry(entries: Member[]) {
        await this.merge(entries);
    }
    servers() {
        return [...this.members.values()]
            .sort((a, b) => a.depth - b.depth)
            .map(({ id, parent, depth, transport, seen }) => ({
                id,
                parent,
                depth,
                transport,
                seen,
            }));
    }
    /**
     * Availability-first: the owner may commit without waiting for standby
     * servers. This deliberately permits divergent histories on a partition.
     */
    private quorum(_cp: VotedCheckpoint): number {
        return 1;
    }

    private verifyPath(
        cp: VotedCheckpoint,
        path: string[],
        current: number,
        origin: number,
        sender: string,
    ) {
        if (!Array.isArray(path)) throw new Error("Missing quorum path");
        if (current === origin) {
            if (path.length || sender !== this.config.id)
                throw new Error("Invalid local quorum path");
            return;
        }
        if (
            !path.length ||
            path[0] !== cp.voters[origin].id ||
            path[path.length - 1] !== sender
        )
            throw new Error("Invalid quorum predecessor");
        let previous = origin - 1;
        for (const id of path) {
            const position = cp.voters.findIndex((v) => v.id === id);
            if (position <= previous || position >= current)
                throw new Error("Invalid quorum path order");
            previous = position;
        }
    }
    private async forwardQuorum(
        cp: VotedCheckpoint,
        op: string,
        args: Record<string, unknown>,
        current: number,
        path: string[],
    ): Promise<any> {
        if (path.length >= this.quorum(cp)) return null;
        let failure: unknown;
        for (const next of cp.voters.slice(current + 1)) {
            try {
                return await this.rpc(next.id, op, { ...args, path });
            } catch (error) {
                failure = error;
            }
        }
        throw failure ?? new Error("Voting quorum unavailable");
    }
    private async validate(cp: VotedCheckpoint, decided = true) {
        if (
            !cp ||
            !Array.isArray(cp.voters) ||
            cp.voters.length === 0 ||
            cp.voters.length > 1000
        )
            throw new Error("Missing voter configuration");
        let previous: Member | undefined;
        for (const member of cp.voters) {
            const verified = await this.identity.inspectPeer(
                member.declaration ?? member.certificate!,
                member.boot,
            );
            if (
                verified.id !== member.id ||
                verified.depth !== member.depth ||
                verified.parent !== member.parent ||
                verified.transport !== member.transport ||
                JSON.stringify(verified.roster) !==
                    JSON.stringify(member.roster) ||
                (previous &&
                    (member.parent !== previous.id ||
                        member.depth !== previous.depth + 1))
            )
                throw new Error("Invalid fixed cohort");
            previous = member;
        }
        const { hash, decision, ...value } = cp;
        if (hash !== (await digest(value)))
            throw new Error("Checkpoint digest mismatch");
        if (decided) {
            if (!cp.decision) throw new Error("Missing quorum decision");
            const claims = readStatement(cp.decision, "etb-room-decision");
            const signer = cp.voters.find((v) => v.id === claims.iss);
            if (!signer) throw new Error("Decision issuer is not a voter");
            const proof = claims;
            const path = proof.voters;
            if (
                proof.hash !== cp.hash ||
                proof.boot !== signer.boot ||
                !Array.isArray(path) ||
                path.length < this.quorum(cp) ||
                path[0] !== cp.ownership.owner ||
                path[path.length - 1] !== signer.id
            )
                throw new Error("Invalid quorum decision");
            let previous =
                cp.voters.findIndex((v) => v.id === cp.ownership.owner) - 1;
            for (const id of path) {
                const index = cp.voters.findIndex((v) => v.id === id);
                if (index <= previous)
                    throw new Error("Invalid decision vote order");
                previous = index;
            }
        }
    }
    private async seal(
        value: Omit<VotedCheckpoint, "hash">,
    ): Promise<VotedCheckpoint> {
        const {
            decision,
            hash: ignored,
            ...withoutDecision
        } = value as VotedCheckpoint;
        return {
            ...withoutDecision,
            hash: await digest(withoutDecision),
        } as VotedCheckpoint;
    }
    private result(cp?: VotedCheckpoint): ControlResult {
        return structuredClone({
            ...(cp ?? { ownership: null, value: null }),
            servers: this.servers(),
        }) as ControlResult;
    }
    private async latestLocal(
        roomId: string,
    ): Promise<VotedCheckpoint | undefined> {
        const committed = (await this.record(roomId)).committed;
        const mirror = this.mirrors.get(roomId);
        if (!committed) return mirror;
        if (!mirror) return committed;
        return compareRoomVersion(mirror.ownership, committed.ownership) > 0
            ? mirror
            : committed;
    }
    async read(roomId: string): Promise<VotedCheckpoint | undefined> {
        const candidates: VotedCheckpoint[] = [];
        const local = await this.latestLocal(roomId);
        if (local) {
            await this.validate(local);
            candidates.push(local);
        }
        await Promise.all(
            [
                ...new Set([
                    ...this.identity.member.roster,
                    ...this.members.keys(),
                ]),
            ]
                .filter((id) => id !== this.config.id)
                .map(async (id) => {
                    try {
                        const cp = await this.rpc(id, "status", { roomId });
                        if (cp) {
                            await this.validate(cp);
                            candidates.push(cp);
                        }
                    } catch {
                        // Unreachable members cannot attest a missing instance.
                    }
                }),
        );
        candidates.sort((a, b) => compareRoomVersion(b.ownership, a.ownership));
        // A fresh room has no checkpoint on any server. The caller decides
        // whether this node may initialize it; recovered rooms still require
        // their signed checkpoint and cannot be recreated from a guess.
        return candidates[0];
    }
    async call(
        op: string,
        args: Record<string, unknown> = {},
    ): Promise<ControlResult> {
        const roomId = args.roomId as string;
        if (op === "register") return this.register();
        if (op === "read") {
            const cp = await this.read(roomId);
            if (!cp && args.expectedInstance)
                throw new Error("Expected checkpoint is unavailable");
            return this.result(cp);
        }
        if (op === "report") return this.report(roomId, args);
        if (op === "snapshot") {
            const cp = (await this.record(roomId)).committed;
            if (!cp) throw new Error("Unknown room");
            void this.broadcast(cp);
            return this.result(cp);
        }
        if (op === "open") {
            const old = await this.read(roomId);
            if (old && old.ownership.lifecycle !== "DELETED") {
                if (old.ownership.owner !== this.config.id)
                    throw new Error("Connect to the current owner");
                return this.result(await this.promote(old, true));
            }
            if (!old && args.expectedInstance)
                throw new Error("Expected checkpoint is unavailable");
            await Promise.race([
                this.register(),
                new Promise<void>((resolve) => setTimeout(resolve, 300)),
            ]);
            const voters: Member[] = [];
            for (const id of this.identity.member.roster.slice(
                this.identity.member.depth,
            )) {
                const member = this.members.get(id);
                if (!member) break;
                voters.push(member);
            }
            if (
                !voters.length ||
                voters[0].id !== this.config.id ||
                voters[0].boot !== this.identity.member.boot
            )
                throw new Error("Creator identity is missing");
            let reachableVoters = 1;
            await Promise.all(
                voters.slice(1).map(async (voter) => {
                    try {
                        const link = await this.connect(voter.id);
                        if (link.member.boot === voter.boot) reachableVoters++;
                    } catch {
                        // Offline voters retain their fixed room slot.
                    }
                }),
            );
            const initial = args.initial as DurableRoom;
            if (
                !initial ||
                initial.game.room.id !== roomId ||
                initial.game.room.isStart ||
                initial.game.room.users.length ||
                Object.keys(initial.sessions).length ||
                Object.keys(initial.events).length
            )
                throw new Error("Invalid fresh room");
            const cp = await this.seal({
                ownership: {
                    roomId,
                    instance: crypto.randomUUID(),
                    owner: this.config.id,
                    epoch: (old?.ownership.epoch ?? 0) + 1,
                    revision: 0,
                    lifecycle: "CREATING",
                    savedAt: Date.now(),
                },
                value: initial,
                voters,
            });
            const initialized = await this.propose(cp, "init", old);
            await Promise.race([
                this.broadcast(initialized),
                new Promise<void>((resolve) => setTimeout(resolve, 150)),
            ]);
            return this.result(initialized);
        }
        const local = await this.record(roomId),
            current = local.committed;
        if (
            !current ||
            current.ownership.owner !== this.config.id ||
            current.ownership.instance !== args.instance ||
            current.ownership.epoch !== args.epoch ||
            local.promised > current.ownership.epoch
        )
            throw new Error("Fenced owner");
        if (op === "confirm") {
            const observations: VotedCheckpoint[] = [];
            const mirror = this.mirrors.get(roomId);
            if (mirror) observations.push(mirror);
            await Promise.allSettled(
                [...this.links.values()].map(async (link) => {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    try {
                        const remote =
                            await Promise.race<VotedCheckpoint | null>([
                                link.call("status", { roomId }),
                                new Promise<null>((resolve) => {
                                    timer = setTimeout(() => resolve(null), 80);
                                }),
                            ]);
                        if (remote) {
                            await this.validate(remote);
                            observations.push(remote);
                        }
                    } finally {
                        if (timer) clearTimeout(timer);
                    }
                }),
            );
            if (
                observations.some(
                    (remote) =>
                        remote.ownership.epoch > current.ownership.epoch ||
                        (remote.ownership.epoch === current.ownership.epoch &&
                            remote.ownership.owner !== this.config.id),
                )
            )
                throw new Error("Fenced by a newer remote owner");
            await this.rpc(this.config.id, "fence", {
                roomId,
                epoch: args.epoch,
                owner: this.config.id,
                progress: true,
            });
            return this.result((await this.record(roomId)).committed);
        }
        if (op === "handoff") {
            this.draining = true;
            return this.result(current);
        }
        if (op !== "commit" && op !== "delete")
            throw new Error("Unknown control operation");
        if (
            current.ownership.lifecycle === "DELETED" ||
            current.ownership.revision !== args.revision
        )
            throw new Error("Revision conflict");
        const value = op === "delete" ? null : (args.value as DurableRoom);
        if (
            op === "delete" &&
            !canDeleteRoom(
                current.value!.game.room,
                Object.keys(current.value!.sessions).length,
            )
        )
            throw new Error("Room still in use");
        if (
            value &&
            (value.game.room.id !== roomId ||
                value.game.revision !== current.ownership.revision + 1)
        )
            throw new Error("Invalid revision");
        const cp = await this.seal({
            ...current,
            decision: undefined,
            ownership: {
                ...current.ownership,
                revision: current.ownership.revision + 1,
                savedAt: Date.now(),
                pausedAt: value?.resumeUntil
                    ? (value.pausedAt ?? current.ownership.pausedAt)
                    : undefined,
                lifecycle:
                    op === "delete"
                        ? "DELETED"
                        : value?.resumeUntil
                          ? "MIGRATING"
                          : "ACTIVE",
            },
            value,
        });
        const decided = await this.propose(
            cp,
            "commit",
            undefined,
            args.kind === "input" ? current : undefined,
        );
        void this.broadcast(decided);
        return this.result(decided);
    }
    private async propose(
        cp: VotedCheckpoint,
        mode: Proposal["mode"],
        base?: VotedCheckpoint,
        deltaBase?: VotedCheckpoint,
    ): Promise<VotedCheckpoint> {
        const statement = await this.identity.statement("etb-room-proposal", {
            hash: cp.hash,
            mode,
        });
        const full: Proposal = { checkpoint: cp, statement, mode, base };
        await this.serial(cp.ownership.roomId, async () => {
            const record = await this.record(cp.ownership.roomId);
            await this.store(cp.ownership.roomId, { ...record, pending: full });
        });
        const wire: Proposal =
            deltaBase?.value && cp.value
                ? {
                      ...full,
                      checkpoint: { ...cp, value: null },
                      baseHash: deltaBase.hash,
                      delta: difference(deltaBase.value, cp.value),
                  }
                : full;
        return this.rpc(this.config.id, "stage", { proposal: wire });
    }
    private async broadcast(cp: VotedCheckpoint): Promise<void> {
        const self = this.identity.member;
        await Promise.allSettled(
            [...this.members.values()]
                .filter((member) => member.depth > self.depth)
                .map((member) => {
                    const voter = cp.voters.find((v) => v.id === member.id);
                    const op =
                        voter && voter.boot === member.boot
                            ? "install"
                            : "mirror";
                    return this.rpc(member.id, op, { checkpoint: cp });
                }),
        );
    }
    async report(
        roomId: string,
        args: Record<string, unknown>,
    ): Promise<ControlResult> {
        const timings = args.diagnosticTimings as
            Record<string, number> | undefined;
        const readStartedAt = performance.now();
        const cp = await this.read(roomId);
        if (timings) timings.readMs = performance.now() - readStartedAt;
        if (!cp || cp.ownership.lifecycle === "DELETED")
            throw new Error("No existing room to restore");
        if (
            args.owner !== cp.ownership.owner ||
            typeof args.revision !== "number" ||
            args.revision > cp.ownership.revision
        )
            return this.result(cp);
        if (
            this.identity.member.depth <=
            cp.voters.find((v) => v.id === cp.ownership.owner)!.depth
        )
            return this.result(cp);
        const probeStartedAt = performance.now();
        try {
            const owner = await this.rpc(cp.ownership.owner, "probe", {
                roomId,
                target: this.config.id,
            });
            if (owner.healthy) return this.result(cp);
            if (!owner.release)
                throw new Error("Owner has not approved transfer");
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === "Owner has not approved transfer"
            )
                throw error;
        } finally {
            if (timings)
                timings.ownerProbeMs = performance.now() - probeStartedAt;
        }
        const promotionStartedAt = performance.now();
        try {
            return this.result(await this.promote(cp));
        } finally {
            if (timings)
                timings.promoteMs = performance.now() - promotionStartedAt;
        }
    }
    private async promote(
        cp: VotedCheckpoint,
        selfRecovery = false,
    ): Promise<VotedCheckpoint> {
        const self = cp.voters.find((v) => v.id === this.config.id);
        if (!self) throw new Error("Server is not in the room voting cohort");
        if (
            self.boot !== this.identity.member.boot ||
            (!selfRecovery &&
                self.depth <=
                    cp.voters.find((v) => v.id === cp.ownership.owner)!.depth)
        )
            throw new Error("Ineligible voter or lost process memory");
        const suffix = cp.voters.slice(
            cp.voters.findIndex((v) => v.id === this.config.id),
        );
        const ballots = await Promise.allSettled(
            suffix.map(async (v) => {
                await this.rpc(v.id, "install", { checkpoint: cp }).catch(
                    () => {},
                );
                return this.rpc(v.id, "ballot", {
                    roomId: cp.ownership.roomId,
                }) as Promise<number>;
            }),
        );
        const reachable = ballots.filter(
            (b): b is PromiseFulfilledResult<number> =>
                b.status === "fulfilled",
        );
        if (reachable.length < this.quorum(cp))
            throw new Error("No surviving voting checkpoint");
        const epoch =
            Math.max(cp.ownership.epoch, ...reachable.map((b) => b.value)) + 1;
        const state = await this.rpc(this.config.id, "promise", {
            roomId: cp.ownership.roomId,
            candidate: this.config.id,
            epoch,
            configuration: cp,
        });
        const latest = state.checkpoint as VotedCheckpoint;
        await this.validate(latest);
        const replacement = await this.seal({
            ...latest,
            decision: undefined,
            ownership: {
                ...latest.ownership,
                owner: this.config.id,
                epoch,
                lifecycle: "MIGRATING",
                pausedAt:
                    latest.ownership.lifecycle === "MIGRATING"
                        ? (latest.value?.pausedAt ??
                          latest.ownership.pausedAt ??
                          state.contact)
                        : state.contact,
            },
        });
        const elected = await this.propose(replacement, "elect", latest);
        await Promise.race([
            this.broadcast(elected),
            new Promise<void>((resolve) => setTimeout(resolve, 150)),
        ]);
        return elected;
    }
    async dispatch(
        peer: Member,
        op: string,
        args: Record<string, any>,
    ): Promise<any> {
        if (peer.roster[0] !== this.config.primary)
            throw new Error("Peer belongs to another cluster");
        if (peer.id !== this.config.id && !this.members.has(peer.id))
            this.members.set(peer.id, peer);
        if (op === "register") {
            await this.merge(args.members);
            return { members: [...this.members.values()] };
        }
        if (
            typeof args.roomId !== "string" &&
            op !== "stage" &&
            op !== "mirror" &&
            op !== "install"
        )
            throw new Error("Missing room ID");
        if (op === "status")
            return (await this.latestLocal(args.roomId)) ?? null;
        if (op === "ballot") return (await this.record(args.roomId)).promised;
        if (op === "prepared") return (await this.record(args.roomId)).pending;
        if (op === "probe") {
            const state = await this.record(args.roomId),
                cp = state.committed;
            // A process that has no committed checkpoint for this room cannot
            // still be serving it as owner. Let a lower voter with a valid
            // checkpoint attempt promotion; promote() still enforces the fixed
            // cohort, boot ID, epoch and checkpoint checks.
            if (!cp || cp.ownership.owner !== this.config.id)
                return { healthy: false, release: true };
            if (this.draining) return { healthy: false, release: true };
            try {
                await this.rpc(this.config.id, "fence", {
                    roomId: args.roomId,
                    epoch: cp.ownership.epoch,
                    owner: this.config.id,
                });
                return { healthy: true };
            } catch {
                return { healthy: false, release: true };
            }
        }
        if (op === "mirror") {
            const cp = args.checkpoint as VotedCheckpoint;
            await this.validate(cp);
            return this.serial(cp.ownership.roomId, async () => {
                const record = await this.record(cp.ownership.roomId);
                const latest = await this.latestLocal(cp.ownership.roomId);
                if (
                    latest &&
                    compareRoomVersion(latest.ownership, cp.ownership) >= 0
                )
                    return false;
                await this.store(cp.ownership.roomId, {
                    ...record,
                    mirror: cp,
                });
                this.mirrors.set(cp.ownership.roomId, cp);
                return true;
            });
        }
        const roomId =
            op === "stage"
                ? args.proposal?.checkpoint?.ownership?.roomId
                : op === "install"
                  ? args.checkpoint?.ownership?.roomId
                  : args.roomId;
        if (typeof roomId !== "string") throw new Error("Invalid room");
        return this.serial(roomId, async () => {
            const record = await this.record(roomId);
            if (op === "install") {
                const cp = args.checkpoint as VotedCheckpoint;
                await this.validate(cp);
                if (cp.ownership.roomId !== roomId)
                    throw new Error("Wrong room for certified checkpoint");
                const self = cp.voters.find((v) => v.id === this.config.id);
                if (self?.boot !== this.identity.member.boot)
                    throw new Error("Voter incarnation changed");
                if (record.promised > cp.ownership.epoch)
                    throw new Error("Newer epoch already promised");
                const previous = record.committed;
                if (
                    previous &&
                    previous.ownership.instance !== cp.ownership.instance &&
                    (previous.ownership.lifecycle !== "DELETED" ||
                        cp.ownership.epoch <= previous.ownership.epoch)
                )
                    throw new Error("Instance replacement lacks tombstone");
                if (
                    previous &&
                    compareRoomVersion(previous.ownership, cp.ownership) >= 0
                )
                    return previous;
                await this.store(roomId, {
                    committed: cp,
                    mirror: record.mirror,
                    promised: Math.max(record.promised, cp.ownership.epoch),
                    candidate: cp.ownership.owner,
                    contact: record.contact || cp.ownership.savedAt,
                });
                return cp;
            }
            if (op === "promise" || op === "fence") {
                const cp = record.committed;
                if (!cp) throw new Error("Voter lost state; cannot vote");
                if (cp.ownership.lifecycle === "DELETED")
                    throw new Error("Deleted instance cannot regain ownership");
                const self = cp.voters.find((v) => v.id === this.config.id);
                if (self?.boot !== this.identity.member.boot)
                    throw new Error("Voter incarnation changed");
                const owner = op === "promise" ? args.candidate : args.owner;
                const index = cp.voters.findIndex(
                        (v) => v.id === this.config.id,
                    ),
                    candidate = cp.voters.findIndex((v) => v.id === owner);
                if (candidate < 0 || index < candidate)
                    throw new Error("Invalid confirmation path");
                const path = (args.path ?? []) as string[];
                this.verifyPath(cp, path, index, candidate, peer.id);
                if (op === "promise") {
                    await this.validate(args.configuration);
                    if (
                        args.configuration.ownership.instance !==
                            cp.ownership.instance ||
                        (await digest(args.configuration.voters)) !==
                            (await digest(cp.voters))
                    )
                        throw new Error("Wrong election configuration");
                    const oldDepth = cp.voters.findIndex(
                        (v) => v.id === cp.ownership.owner,
                    );
                    if (
                        candidate < oldDepth ||
                        args.epoch <= cp.ownership.epoch ||
                        args.epoch < record.promised ||
                        (args.epoch === record.promised &&
                            record.candidate !== owner)
                    )
                        throw new Error("Promise conflict");
                    await this.store(roomId, {
                        ...record,
                        promised: args.epoch,
                        candidate: owner,
                    });
                } else {
                    if (
                        cp.ownership.owner !== owner ||
                        cp.ownership.epoch !== args.epoch ||
                        record.promised > args.epoch
                    )
                        throw new Error("Fenced owner");
                    if (args.progress === true)
                        await this.store(roomId, {
                            ...record,
                            contact: Date.now(),
                        });
                }
                const accepted = [...path, this.config.id];
                return (
                    (await this.forwardQuorum(
                        cp,
                        op,
                        args,
                        index,
                        accepted,
                    )) ?? {
                        checkpoint: cp,
                        contact: record.contact || cp.ownership.savedAt,
                    }
                );
            }
            if (op !== "stage") throw new Error("Unsupported RPC");
            let proposal = args.proposal as Proposal,
                cp = proposal.checkpoint;
            const path = proposal.path ?? [];
            if (proposal.delta) {
                if (
                    record.committed &&
                    record.committed.hash === proposal.baseHash &&
                    record.committed.value
                )
                    cp = {
                        ...cp,
                        value: applyDifference(
                            record.committed.value,
                            proposal.delta,
                        ),
                    };
                else {
                    const full = await this.rpc(
                        cp.ownership.owner,
                        "prepared",
                        { roomId },
                    );
                    if (full?.checkpoint.hash !== cp.hash)
                        throw new Error("Snapshot repair unavailable");
                    proposal = { ...full, path };
                    cp = full.checkpoint;
                }
            }
            await this.validate(cp, false);
            const owner = cp.voters.find((v) => v.id === cp.ownership.owner)!;
            const proof = readStatement(
                proposal.statement ?? proposal.proof!,
                "etb-room-proposal",
                owner.id,
            );
            if (
                proof.hash !== cp.hash ||
                proof.mode !== proposal.mode ||
                proof.sub !== owner.boot
            )
                throw new Error("Invalid owner statement");
            const index = cp.voters.findIndex((v) => v.id === this.config.id),
                start = cp.voters.findIndex((v) => v.id === owner.id);
            if (
                index < start ||
                cp.voters[index]?.boot !== this.identity.member.boot
            )
                throw new Error("Wrong replication path/incarnation");
            this.verifyPath(cp, path, index, start, peer.id);
            const old = record.committed;
            if (
                record.promised > cp.ownership.epoch ||
                (record.promised === cp.ownership.epoch &&
                    record.candidate &&
                    record.candidate !== owner.id)
            )
                throw new Error("Fenced proposal");
            if (old?.hash === cp.hash) {
                await this.validate(old);
                return old;
            }
            if (proposal.mode === "init") {
                let released = !old || old.ownership.lifecycle === "DELETED";
                if (proposal.base) {
                    const base = proposal.base;
                    await this.validate(base);
                    if (
                        base.ownership.roomId !== roomId ||
                        base.ownership.lifecycle !== "DELETED" ||
                        base.ownership.instance === cp.ownership.instance ||
                        base.ownership.epoch >= cp.ownership.epoch ||
                        (old &&
                            (base.ownership.instance !==
                                old.ownership.instance ||
                                base.ownership.epoch < old.ownership.epoch ||
                                (base.ownership.epoch === old.ownership.epoch &&
                                    base.ownership.revision <
                                        old.ownership.revision) ||
                                (await digest(base.voters)) !==
                                    (await digest(old.voters))))
                    )
                        throw new Error("Invalid release tombstone");
                    released = true;
                }
                if (
                    JSON.stringify(cp.voters.map((v) => v.id)) !==
                        JSON.stringify(
                            this.identity.member.roster.slice(
                                owner.depth,
                                owner.depth + cp.voters.length,
                            ),
                        ) ||
                    start !== 0 ||
                    !released ||
                    (old &&
                        (cp.ownership.epoch <= old.ownership.epoch ||
                            cp.ownership.instance ===
                                old.ownership.instance)) ||
                    cp.value?.game.room.isStart ||
                    cp.value?.game.room.users.length ||
                    Object.keys(cp.value?.sessions ?? {}).length
                )
                    throw new Error("Cannot replace an existing game");
            } else if (proposal.mode === "elect") {
                await this.validate(proposal.base!);
                if (
                    !old ||
                    record.promised !== cp.ownership.epoch ||
                    record.candidate !== owner.id ||
                    proposal.base!.ownership.instance !==
                        cp.ownership.instance ||
                    proposal.base!.ownership.revision !==
                        cp.ownership.revision ||
                    cp.ownership.epoch <= old.ownership.epoch
                )
                    throw new Error("Missing election barrier");
            } else if (
                !old ||
                old.ownership.instance !== cp.ownership.instance ||
                old.ownership.epoch !== cp.ownership.epoch ||
                old.ownership.owner !== owner.id ||
                cp.ownership.revision !== old.ownership.revision + 1 ||
                old.ownership.lifecycle === "DELETED"
            )
                throw new Error("Out-of-order revision");
            const staged = { ...proposal, checkpoint: cp, delta: undefined };
            await this.store(roomId, {
                ...record,
                promised: cp.ownership.epoch,
                candidate: owner.id,
                pending: staged,
            });
            const accepted = [...path, this.config.id];
            let decided: VotedCheckpoint | undefined;
            if (accepted.length >= this.quorum(cp)) {
                decided = {
                    ...cp,
                    decision: await this.identity.statement(
                        "etb-room-decision",
                        {
                            hash: cp.hash,
                            boot: this.identity.member.boot,
                            voters: accepted,
                        },
                        31536000,
                    ),
                };
            } else {
                let lastError: unknown;
                for (const next of cp.voters.slice(index + 1)) {
                    try {
                        decided = await this.rpc(next.id, "stage", {
                            proposal: { ...proposal, path: accepted },
                        });
                        break;
                    } catch (error) {
                        lastError = error;
                    }
                }
                if (!decided)
                    throw lastError ?? new Error("Voting quorum unavailable");
            }
            await this.validate(decided);
            if (decided.hash !== cp.hash) throw new Error("Wrong ACK");
            await this.store(roomId, {
                committed: decided,
                mirror: record.mirror,
                promised: cp.ownership.epoch,
                candidate: owner.id,
                contact: Date.now(),
            });
            return decided;
        });
    }
    close() {
        for (const link of this.links.values()) link.close();
        this.links.clear();
    }
}
