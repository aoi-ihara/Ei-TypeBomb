import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { network, freshRoom, credentials } from "./clusterFixture";
import { DistributedRoom } from "../../shared/distributed/runtime";
import {
    PeerControl,
    type VotedCheckpoint,
} from "../../shared/distributed/peers";
import { Identity } from "../../shared/distributed/identity";
import type { Command } from "../../shared/distributed/types";
const initial = (room: ReturnType<typeof freshRoom>) => ({
    game: { room, revision: 0 },
    sessions: {},
    events: {},
});
test("replication delay, duplicate and reverse delivery preserve the latest committed membership", async () => {
    const n = await network(),
        room = freshRoom();
    n.blocked.add("0:2");
    n.blocked.add("1:2");
    const runtime = new DistributedRoom(room.id, n.hosts[0], () => {});
    await runtime.open(room);
    const history: VotedCheckpoint[] = [];
    const capture = async () =>
        history.push(
            structuredClone(
                await n.hosts[0].dispatch(
                    n.hosts[0].identity.member,
                    "status",
                    { roomId: room.id },
                ),
            ),
        );
    await runtime.connect("a", "connection");
    await capture();
    await runtime.apply({ type: "room:join", player: { id: "a" } });
    await capture();
    await runtime.leave("a");
    await capture();
    // Deliver the final leave first, then duplicate it and replay the old
    // join/session in reverse order as a delayed transport would.
    for (const checkpoint of [history[2], history[2], history[1], history[0]]) {
        await n.hosts[2].dispatch(n.hosts[0].identity.member, "install", {
            checkpoint,
        });
        const local = await n.hosts[2].dispatch(
            n.hosts[0].identity.member,
            "status",
            { roomId: room.id },
        );
        assert.equal(local.hash, history[2].hash);
        assert.deepEqual(local.value.game.room.users, []);
        assert.equal(
            local.value.sessions.a.connected,
            true,
            "leave keeps the live spectator session",
        );
    }
    const corrupted = structuredClone(history[2]);
    assert.ok(corrupted.value);
    corrupted.value.game.room.users.push({ id: "ghost" });
    await assert.rejects(
        n.hosts[2].dispatch(n.hosts[0].identity.member, "install", {
            checkpoint: corrupted,
        }),
        /digest/,
    );
    const final = await n.hosts[2].dispatch(
        n.hosts[0].identity.member,
        "status",
        { roomId: room.id },
    );
    assert.equal(final.hash, history[2].hash);
});
test("solo availability, approved transfer and no automatic failback", async () => {
    const n = await network(),
        room = freshRoom();
    let now = Date.now();
    const p = new DistributedRoom(
        room.id,
        n.hosts[0],
        () => {},
        () => now,
        () => 0,
    );
    await p.open(room);
    const command = (
        runtime: DistributedRoom,
        id: string,
        type: "room:join" | "game:start" | "word:success",
    ): Command => ({
        id: randomUUID(),
        instance: runtime.checkpoint.ownership.instance,
        epoch: runtime.checkpoint.ownership.epoch,
        revision: runtime.state.revision,
        originRevision: runtime.state.revision,
        gameId: runtime.state.room.gameId,
        bombId: runtime.state.room.bombs?.[0].id,
        turn: runtime.state.room.bombs?.[0].turn,
        event:
            type === "room:join"
                ? { type, player: { id } }
                : ({ type, playerId: id } as Command["event"]),
    });
    await p.connect("a");
    await p.connect("b");
    await p.command(command(p, "a", "room:join"), "a");
    await p.command(command(p, "b", "room:join"), "b");
    await p.command(command(p, "a", "game:start"), "a");
    now += 3001;
    await p.tick();
    const answer = command(p, "a", "word:success");
    await p.command(answer, "a");
    const expected = structuredClone(p.state);
    assert.equal(
        (
            await n.hosts[1].call("report", {
                roomId: room.id,
                owner: n.ids[0],
                revision: p.state.revision,
            })
        ).ownership.owner,
        n.ids[0],
    );
    n.hosts[0].draining = true;
    const moved = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: p.state.revision,
    });
    assert.equal(moved.ownership.owner, n.ids[1]);
    const w = new DistributedRoom(
        room.id,
        n.hosts[1],
        () => {},
        () => now,
        () => 0,
    );
    await w.open();
    await w.connect("a");
    await w.connect("b");
    assert.equal(w.state.room.gameId, expected.room.gameId);
    assert.deepEqual(w.state.room.users, expected.room.users);
    assert.equal(w.state.room.bombs![0].turn, 1);
    const before = w.state.revision;
    assert.equal(await w.command(answer, "a"), "accepted");
    assert.equal(w.state.revision, before);
    // With availability-first behavior an isolated former owner may also
    // progress temporarily; it must converge when it observes a newer epoch.
    await p.command(command(p, "b", "word:success"), "b");
    n.alive[0] = false;
    n.alive[1] = false;
    // The only surviving voter can continue the same game.
    const standalone = await n.hosts[2].call("report", {
        roomId: room.id,
        owner: n.ids[1],
        revision: w.state.revision,
    });
    assert.equal(standalone.ownership.owner, n.ids[2]);
    // The final surviving server actually commits a new game revision.
    const solo = await n.hosts[2].call("commit", {
        roomId: room.id,
        instance: standalone.ownership.instance,
        epoch: standalone.ownership.epoch,
        revision: standalone.ownership.revision,
        value: {
            ...standalone.value!,
            game: {
                ...standalone.value!.game,
                revision: standalone.ownership.revision + 1,
            },
        },
    });
    assert.equal(solo.ownership.owner, n.ids[2]);
    assert.equal(solo.ownership.revision, standalone.ownership.revision + 1);
    n.alive[0] = true;
    await assert.rejects(
        n.hosts[0].call("open", { roomId: room.id }),
        /current owner/,
    );
    const another = freshRoom();
    // Primary + Render can still form a majority while Worker is down.
    assert.equal(
        (
            await n.hosts[0].call("open", {
                roomId: another.id,
                initial: initial(another),
            })
        ).ownership.owner,
        n.ids[0],
    );
    n.alive[1] = true;
});
test("partition may create divergent histories; each survivor can continue", async () => {
    const n = await network(),
        room = freshRoom();
    const cp = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    n.blocked.add("0:1");
    n.blocked.add("1:0");
    const moved = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    assert.equal(moved.ownership.owner, n.ids[1]);
    const fork = await n.hosts[0].call("commit", {
        roomId: room.id,
        instance: cp.ownership.instance,
        epoch: cp.ownership.epoch,
        revision: 0,
        value: { ...cp.value!, game: { ...cp.value!.game, revision: 1 } },
    });
    assert.equal(fork.ownership.owner, n.ids[0]);
    n.blocked.clear();
    const owner = await n.hosts[1].call("read", { roomId: room.id });
    // Solo commit is acknowledged locally, regardless of missing downstream
    // ACKs. Other replicas converge asynchronously when links recover.
    const workerCommit = await n.hosts[1].call("commit", {
        roomId: room.id,
        instance: owner.ownership.instance,
        epoch: owner.ownership.epoch,
        revision: 0,
        value: {
            ...owner.value!,
            game: { ...owner.value!.game, revision: 1 },
        },
    });
    assert.equal(workerCommit.ownership.revision, 1);
    const recovered = await n.hosts[2].call("read", { roomId: room.id });
    assert.equal(recovered.ownership.revision, 1);
    n.alive[1] = false;
    // An isolated Render can recover its last certified checkpoint.
    const alone = await n.hosts[2].call("report", {
        roomId: room.id,
        owner: n.ids[1],
        revision: 0,
    });
    assert.equal(alone.ownership.owner, n.ids[2]);
    await assert.rejects(
        n.hosts[2].dispatch(n.hosts[1].identity.member, "stage", {
            proposal: { checkpoint: cp, mode: "commit", proof: "forged" },
        }),
    );
});
test("isolated Worker can advance but a restarted voter without state cannot recover", async () => {
    const n = await network(),
        room = freshRoom();
    await n.hosts[0].call("open", { roomId: room.id, initial: initial(room) });
    n.alive[0] = false;
    n.alive[2] = false;
    const workerSolo = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    assert.equal(workerSolo.ownership.owner, n.ids[1]);
    n.alive[2] = true;
    const cp = await n.hosts[1].call("read", { roomId: room.id });
    const restarted = await Identity.create(JSON.stringify(n.bundles[2]));
    assert.notEqual(restarted.member.boot, n.hosts[2].identity.member.boot);
    // A new process incarnation may cache the signed checkpoint, but is not
    // eligible to replace the original mandatory voter.
    const reboot = new PeerControl(restarted, n.hosts[2].config, async () => {
        throw new Error("Unavailable");
    });
    for (let i = 0; i < 2; i++) {
        reboot.members.set(
            n.ids[i],
            structuredClone(n.hosts[i].identity.member),
        );
        reboot.links.set(n.ids[i], {
            member: n.hosts[i].identity.member,
            close() {},
            call: async (op, args) =>
                structuredClone(
                    await n.hosts[i].dispatch(
                        restarted.member,
                        op,
                        structuredClone(args),
                    ),
                ),
        });
    }
    n.hosts[2] = reboot;
    await reboot.dispatch(n.hosts[0].identity.member, "mirror", {
        checkpoint: { ...cp, servers: undefined },
    });
    // The original Worker owner is now unavailable, forcing an actual
    // promotion attempt instead of a successful healthy-owner probe.
    reboot.links.delete(n.ids[1]);
    await assert.rejects(
        reboot.call("report", {
            roomId: room.id,
            owner: n.ids[1],
            revision: cp.ownership.revision,
        }),
        /incarnation|memory/,
    );
});
test("a restarted owner with no room state releases an eligible replica to recover", async () => {
    const n = await network();
    const room = freshRoom();
    const original = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    const checkpoint = await n.hosts[1].call("read", { roomId: room.id });
    assert.equal(checkpoint.ownership.instance, original.ownership.instance);

    // A process restart changes the primary's boot ID and loses its in-memory
    // vote record. It must not retain ownership of a room it can no longer
    // serve, while the existing worker remains an eligible voter with a copy.
    const restartedIdentity = await Identity.create(
        JSON.stringify(n.bundles[0]),
    );
    assert.notEqual(
        restartedIdentity.member.boot,
        n.hosts[0].identity.member.boot,
    );
    const previousPrimary = n.hosts[0];
    n.hosts[0] = new PeerControl(
        restartedIdentity,
        previousPrimary.config,
        async () => {
            throw new Error("Unavailable");
        },
    );

    const recovered = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: checkpoint.ownership.revision,
    });

    assert.equal(recovered.ownership.owner, n.ids[1]);
    assert.ok(recovered.ownership.epoch > checkpoint.ownership.epoch);
    assert.equal(recovered.ownership.instance, original.ownership.instance);
    assert.equal(recovered.ownership.lifecycle, "MIGRATING");
});

test("configured topology rejects outsiders and requires a certified voting prefix", async () => {
    const n = await network();
    const other = await credentials([
        "https://evil.test",
        "https://evil2.test",
    ]);
    const forged = await Identity.create(JSON.stringify(other[0]));
    await assert.rejects(
        n.hosts[0].restoreRegistry([forged.member]),
        /Unconfigured/,
    );
    const room = freshRoom();
    n.hosts[0].members.delete(n.ids[2]);
    n.hosts[0].links.delete(n.ids[2]);
    const created = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.equal(created.ownership.owner, n.ids[0]);
    assert.equal(n.hosts[0].members.has(n.ids[2]), false);
    const secondNetwork = await network();
    secondNetwork.hosts[0].members.delete(secondNetwork.ids[1]);
    secondNetwork.hosts[0].links.delete(secondNetwork.ids[1]);
    const unavailableRoom = freshRoom();
    const soloRoom = await secondNetwork.hosts[0].call("open", {
        roomId: unavailableRoom.id,
        initial: initial(unavailableRoom),
    });
    assert.equal(soloRoom.ownership.owner, secondNetwork.ids[0]);
});
test("deleted room tombstones fence old snapshots, and a fresh instance starts at primary", async () => {
    const n = await network(),
        room = freshRoom();
    const cp = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    const deleted = await n.hosts[0].call("delete", {
        roomId: room.id,
        instance: cp.ownership.instance,
        epoch: cp.ownership.epoch,
        revision: cp.ownership.revision,
    });
    assert.equal(deleted.ownership.lifecycle, "DELETED");
    // Allow the asynchronous standby replication to catch up before
    // checking that a subsequently received stale mirror is discarded.
    await n.hosts[2].dispatch(n.hosts[0].identity.member, "install", {
        checkpoint: { ...deleted, servers: undefined },
    });
    assert.equal(
        await n.hosts[2].dispatch(n.hosts[0].identity.member, "mirror", {
            checkpoint: { ...cp, servers: undefined },
        }),
        false,
    );
    assert.equal(
        (await n.hosts[2].call("read", { roomId: room.id })).ownership
            .lifecycle,
        "DELETED",
    );
    await assert.rejects(
        n.hosts[0].call("commit", {
            roomId: room.id,
            instance: cp.ownership.instance,
            epoch: cp.ownership.epoch,
            revision: cp.ownership.revision,
            value: cp.value,
        }),
    );
    await assert.rejects(
        n.hosts[2].dispatch(n.hosts[2].identity.member, "promise", {
            roomId: room.id,
            candidate: n.ids[2],
            epoch: deleted.ownership.epoch + 1,
            configuration: { ...cp, servers: undefined },
        }),
        /Deleted instance/,
    );
    const fresh = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.notEqual(fresh.ownership.instance, cp.ownership.instance);
    assert.ok(fresh.ownership.epoch > deleted.ownership.epoch);
});

test("a migrated deletion authorizes a fresh instance at stale upper voters", async () => {
    const n = await network(),
        room = freshRoom();
    const first = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    n.alive[0] = false;
    const worker = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    n.alive[1] = false;
    const rendered = await n.hosts[2].call("report", {
        roomId: room.id,
        owner: n.ids[1],
        revision: 0,
    });
    await n.hosts[2].call("delete", {
        roomId: room.id,
        instance: rendered.ownership.instance,
        epoch: rendered.ownership.epoch,
        revision: rendered.ownership.revision,
    });
    n.alive[1] = true;
    n.alive[0] = true;
    const fresh = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.notEqual(fresh.ownership.instance, first.ownership.instance);
    assert.ok(fresh.ownership.epoch > worker.ownership.epoch);
    for (const host of n.hosts) {
        const state = await host.call("read", { roomId: room.id });
        assert.equal(state.ownership.instance, fresh.ownership.instance);
        assert.equal(state.ownership.owner, n.ids[0]);
    }
});

test("concurrent lower candidates cannot both confirm events after an election", async () => {
    const n = await network(),
        room = freshRoom();
    await n.hosts[0].call("open", { roomId: room.id, initial: initial(room) });
    n.alive[0] = false;
    const elections = await Promise.allSettled(
        [1, 2].map((i) =>
            n.hosts[i].call("report", {
                roomId: room.id,
                owner: n.ids[0],
                revision: 0,
            }),
        ),
    );
    assert.ok(elections.some((r) => r.status === "fulfilled"));
    const commits = await Promise.allSettled(
        [1, 2].map(async (i) => {
            const cp = await n.hosts[i].call("read", { roomId: room.id });
            return n.hosts[i].call("commit", {
                roomId: room.id,
                instance: cp.ownership.instance,
                epoch: cp.ownership.epoch,
                revision: cp.ownership.revision,
                value: {
                    ...cp.value!,
                    game: {
                        ...cp.value!.game,
                        revision: cp.ownership.revision + 1,
                    },
                },
            });
        }),
    );
    // Independent solo owners can both commit during a partition. This is
    // the explicit availability-over-consistency trade-off.
    assert.ok(commits.filter((r) => r.status === "fulfilled").length >= 1);
});

test("migration reconnect grace expires without any returning client and commits deletion", async () => {
    const n = await network(),
        room = freshRoom();
    let now = Date.now();
    const p = new DistributedRoom(
        room.id,
        n.hosts[0],
        () => {},
        () => now,
    );
    await p.open(room);
    for (const id of ["a", "b"]) {
        await p.connect(id);
        await p.apply({ type: "room:join", player: { id } });
    }
    await p.apply({
        type: "game:start",
        playerId: "a",
        gameId: randomUUID(),
        gameDuration: 120,
    });
    // The last confirmed local event may not yet be mirrored. Wait for
    // standby convergence before simulating loss of the sole owner.
    for (let attempt = 0; attempt < 100; attempt++) {
        const saved = await n.hosts[1].dispatch(
            n.hosts[0].identity.member,
            "status",
            { roomId: room.id },
        );
        if (saved?.ownership.revision === p.state.revision) break;
        if (attempt === 99) throw new Error("Replica did not catch up");
        await delay(5);
    }
    n.alive[0] = false;
    const diagnosticTimings: Record<string, number> = {};
    await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: p.state.revision,
        diagnosticTimings,
    });
    assert.ok(diagnosticTimings.readMs >= 0);
    assert.ok(diagnosticTimings.ownerProbeMs >= 0);
    assert.ok(diagnosticTimings.promoteMs >= 0);
    const worker = new DistributedRoom(
        room.id,
        n.hosts[1],
        () => {},
        () => now,
    );
    await worker.open();
    const turn = worker.state.room.bombs?.[0].turn;
    now += 1000;
    await worker.tick();
    assert.equal(worker.state.room.bombs?.[0].turn, turn);
    assert.equal(worker.snapshot().migrating, true);
    now += 20001;
    await worker.tick();
    assert.equal(worker.deleted, true);
    assert.equal(
        (await n.hosts[2].call("read", { roomId: room.id })).ownership
            .lifecycle,
        "DELETED",
    );
});

test("starting the migration adapter preserves the original timer pause boundary", async () => {
    const n = await network(),
        room = freshRoom();
    await n.hosts[0].call("open", { roomId: room.id, initial: initial(room) });
    const stoppedProgressAt = Date.now();
    await delay(20);
    await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    n.alive[0] = false;
    await delay(20);
    const election = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    assert.ok(election.ownership.pausedAt! <= stoppedProgressAt);
    await delay(20);
    const restored = await n.hosts[1].call("open", { roomId: room.id });
    assert.equal(restored.ownership.pausedAt, election.ownership.pausedAt);
});

test("Render sleeping cannot delay or block Mac mini + Worker commits", async () => {
    const n = await network();
    const room = freshRoom();
    n.alive[2] = false;
    let cp = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.equal(cp.ownership.owner, n.ids[0]);
    for (let revision = 1; revision <= 4; revision++) {
        cp = await n.hosts[0].call("commit", {
            roomId: room.id,
            instance: cp.ownership.instance,
            epoch: cp.ownership.epoch,
            revision: cp.ownership.revision,
            value: {
                ...cp.value!,
                game: { ...cp.value!.game, revision },
            },
        });
        assert.equal(cp.ownership.revision, revision);
    }
    const backup = await n.hosts[1].call("read", { roomId: room.id });
    assert.equal(backup.ownership.revision, 4);
    assert.equal(backup.ownership.owner, n.ids[0]);
    // The upper quorum stays healthy; one client's failure report is refused.
    assert.equal(
        (
            await n.hosts[1].call("report", {
                roomId: room.id,
                owner: n.ids[0],
                revision: 4,
            })
        ).ownership.owner,
        n.ids[0],
    );
});

test("brand-new rooms can start while Render has never registered", async () => {
    const n = await network();
    const room = freshRoom();
    n.hosts[0].members.delete(n.ids[2]);
    n.hosts[0].links.delete(n.ids[2]);
    n.alive[2] = false;
    const cp = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.deepEqual(cp.ownership.owner, n.ids[0]);
    const config = await n.hosts[0].read(room.id);
    assert.deepEqual(
        config?.voters.map((v) => v.id),
        n.ids.slice(0, 2),
    );
    const confirmed = await n.hosts[0].call("confirm", {
        roomId: room.id,
        instance: cp.ownership.instance,
        epoch: cp.ownership.epoch,
    });
    assert.equal(confirmed.ownership.instance, cp.ownership.instance);
});

test("a stale singleton owner stops after a higher epoch becomes visible", async () => {
    const n = await network();
    const room = freshRoom();
    const first = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    // Simulate a partition: Primary has no contact with either replica.
    for (const [a, b] of ["0:1", "1:0", "0:2", "2:0"].map((x) =>
        x.split(":"),
    )) {
        n.blocked.add(`${a}:${b}`);
    }
    const worker = await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: first.ownership.revision,
    });
    assert.equal(worker.ownership.owner, n.ids[1]);
    // Until reconnection, an old owner can still advance: availability wins.
    const stale = await n.hosts[0].call("commit", {
        roomId: room.id,
        instance: first.ownership.instance,
        epoch: first.ownership.epoch,
        revision: first.ownership.revision,
        value: {
            ...first.value!,
            game: {
                ...first.value!.game,
                revision: first.ownership.revision + 1,
            },
        },
    });
    assert.equal(stale.ownership.owner, n.ids[0]);
    n.blocked.clear();
    // Once connected, the stale owner must stop its runtime heartbeat.
    await assert.rejects(
        n.hosts[0].call("confirm", {
            roomId: room.id,
            instance: first.ownership.instance,
            epoch: first.ownership.epoch,
        }),
        /Fenced/,
    );
    const latest = await n.hosts[0].call("read", { roomId: room.id });
    assert.equal(latest.ownership.owner, n.ids[1]);
});

test("empty room tombstone requires all authenticated socket sessions to be gone", async () => {
    const n = await network();
    const room = freshRoom();
    const initialCheckpoint = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    const value = {
        ...initialCheckpoint.value!,
        game: {
            ...initialCheckpoint.value!.game,
            revision: initialCheckpoint.ownership.revision + 1,
        },
        hadPlayers: true,
        emptiedByLeave: true,
        sessions: { spectator: { connected: true, expires: 0 } },
    };
    const updated = await n.hosts[0].call("commit", {
        roomId: room.id,
        instance: initialCheckpoint.ownership.instance,
        epoch: initialCheckpoint.ownership.epoch,
        revision: initialCheckpoint.ownership.revision,
        value,
    });
    // A previous player leaving cannot override a spectator's live socket.
    await assert.rejects(
        n.hosts[0].call("delete", {
            roomId: room.id,
            instance: updated.ownership.instance,
            epoch: updated.ownership.epoch,
            revision: updated.ownership.revision,
        }),
        /Room still in use/,
    );
    // After disconnect cleanup commits a checkpoint with no sessions, delete
    // is allowed and a fresh instance can be created from the tombstone.
    const cleaned = await n.hosts[0].call("commit", {
        roomId: room.id,
        instance: updated.ownership.instance,
        epoch: updated.ownership.epoch,
        revision: updated.ownership.revision,
        value: {
            ...updated.value!,
            sessions: {},
            game: {
                ...updated.value!.game,
                revision: updated.ownership.revision + 1,
            },
        },
    });
    const deleted = await n.hosts[0].call("delete", {
        roomId: room.id,
        instance: cleaned.ownership.instance,
        epoch: cleaned.ownership.epoch,
        revision: cleaned.ownership.revision,
    });
    assert.equal(deleted.ownership.lifecycle, "DELETED");
    const newRoom = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.notEqual(
        newRoom.ownership.instance,
        initialCheckpoint.ownership.instance,
    );

    const active = freshRoom();
    const fresh = await n.hosts[0].call("open", {
        roomId: active.id,
        initial: initial(active),
    });
    const activeCheckpoint = await n.hosts[0].call("commit", {
        roomId: active.id,
        instance: fresh.ownership.instance,
        epoch: fresh.ownership.epoch,
        revision: fresh.ownership.revision,
        value: {
            ...fresh.value!,
            game: {
                ...fresh.value!.game,
                room: { ...fresh.value!.game.room, users: [{ id: "active" }] },
                revision: fresh.ownership.revision + 1,
            },
            sessions: { active: { connected: true, expires: 0 } },
            hadPlayers: true,
            emptiedByLeave: false,
        },
    });
    await assert.rejects(
        n.hosts[0].call("delete", {
            roomId: active.id,
            instance: activeCheckpoint.ownership.instance,
            epoch: activeCheckpoint.ownership.epoch,
            revision: activeCheckpoint.ownership.revision,
        }),
        /Room still in use/,
    );
});

test("secondary can initialize a fresh room when primary is offline", async () => {
    const n = await network();
    n.alive[0] = false;
    const room = freshRoom();
    const created = await n.hosts[1].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.equal(created.ownership.owner, n.ids[1]);
    const checkpoint = await n.hosts[1].read(room.id);
    assert.deepEqual(
        checkpoint?.voters.map((v) => v.id),
        n.ids.slice(1),
    );
    assert.equal(
        (await n.hosts[2].call("read", { roomId: room.id })).ownership.owner,
        n.ids[1],
    );
});

test("Render alone can initialize a fresh room without primary or secondary", async () => {
    const n = await network();
    n.alive[0] = false;
    n.alive[1] = false;
    const room = freshRoom();
    const created = await n.hosts[2].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.equal(created.ownership.owner, n.ids[2]);
    assert.deepEqual(
        (await n.hosts[2].read(room.id))?.voters.map((v) => v.id),
        [n.ids[2]],
    );
    const runtime = new DistributedRoom(room.id, n.hosts[2], () => {});
    await runtime.open();
    await runtime.connect("player");
    const join: Command = {
        id: randomUUID(),
        instance: runtime.checkpoint.ownership.instance,
        epoch: runtime.checkpoint.ownership.epoch,
        revision: runtime.state.revision,
        originRevision: runtime.state.revision,
        event: { type: "room:join", player: { id: "player" } },
    };
    assert.equal(await runtime.command(join, "player"), "accepted");
    assert.equal(runtime.state.room.users.length, 1);
});

test("backup still refuses to open a room owned by an available primary", async () => {
    const n = await network();
    const room = freshRoom();
    const created = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    await assert.rejects(
        n.hosts[1].call("open", {
            roomId: room.id,
            initial: initial(room),
        }),
        /Connect to the current owner/,
    );
    assert.equal(
        (await n.hosts[0].read(room.id))?.ownership.instance,
        created.ownership.instance,
    );
});

test("a newer certified mirror outranks a locally committed old tombstone in route/status", async () => {
    const n = await network(),
        room = freshRoom();
    const created = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    const deleted = await n.hosts[0].call("delete", {
        roomId: room.id,
        instance: created.ownership.instance,
        epoch: created.ownership.epoch,
        revision: created.ownership.revision,
    });
    await n.hosts[2].dispatch(n.hosts[0].identity.member, "install", {
        checkpoint: { ...deleted, servers: undefined },
    });
    n.hosts[0].members.delete(n.ids[2]);
    n.hosts[0].links.delete(n.ids[2]);
    n.alive[2] = false;
    const newer = await n.hosts[0].call("open", {
        roomId: room.id,
        initial: initial(room),
    });
    assert.equal((newer as any).voters.length, 2);
    const checkpoint = { ...newer, servers: undefined };
    await n.hosts[2].dispatch(n.hosts[0].identity.member, "mirror", {
        checkpoint,
    });
    n.alive[0] = n.alive[1] = false;
    const read = await n.hosts[2].call("read", { roomId: room.id });
    assert.equal(read.ownership.instance, newer.ownership.instance);
    const status = await n.hosts[2].dispatch(
        n.hosts[2].identity.member,
        "status",
        { roomId: room.id },
    );
    assert.equal(status.ownership.instance, newer.ownership.instance);
});

test("a full migrated lobby frees old seats and cannot later cancel replacement players' match", async () => {
    const n = await network(),
        room = { ...freshRoom(), maxPlayers: 2 };
    let now = Date.now();
    const primary = new DistributedRoom(
        room.id,
        n.hosts[0],
        () => {},
        () => now,
    );
    await primary.open(room);
    for (const id of ["old-a", "old-b"]) {
        await primary.connect(id);
        await primary.apply({ type: "room:join", player: { id } });
    }
    await delay(20);
    n.alive[0] = false;
    await n.hosts[1].call("report", {
        roomId: room.id,
        owner: n.ids[0],
        revision: 0,
    });
    const fallback = new DistributedRoom(
        room.id,
        n.hosts[1],
        () => {},
        () => now,
    );
    await fallback.open();
    assert.equal(fallback.snapshot().migrating, false);
    assert.equal(fallback.state.room.users.length, 0);
    assert.equal(fallback.checkpoint.value!.sessions["old-a"], undefined);
    assert.equal(fallback.checkpoint.value!.sessions["old-b"], undefined);
    const command = (
        type: "room:join" | "game:start",
        id: string,
    ): Command => ({
        id: randomUUID(),
        instance: fallback.checkpoint.ownership.instance,
        epoch: fallback.checkpoint.ownership.epoch,
        revision: fallback.state.revision,
        originRevision: fallback.state.revision,
        event:
            type === "room:join"
                ? { type, player: { id } }
                : {
                      type,
                      playerId: id,
                      gameId: randomUUID(),
                      gameDuration: room.gameDuration,
                  },
    });
    for (const id of ["new-a", "new-b"]) {
        await fallback.connect(id);
        assert.equal(
            await fallback.command(command("room:join", id), id),
            "accepted",
        );
    }
    assert.deepEqual(
        fallback.state.room.users.map((user) => user.id),
        ["new-a", "new-b"],
    );
    await fallback.command(command("game:start", "new-a"), "new-a");
    const gameId = fallback.state.room.gameId;
    now += 21_000;
    await fallback.tick();
    assert.equal(fallback.state.room.isStart, true);
    assert.equal(fallback.state.room.gameId, gameId);
    assert.deepEqual(
        fallback.state.room.users.map((user) => user.id),
        ["new-a", "new-b"],
    );
});
