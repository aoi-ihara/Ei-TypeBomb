import { getTypingAnswer } from "./typing-answer.cjs";
import {
    getOnlineStudyFormat,
    onlineChoiceOptions,
    type WordSubmission,
} from "./study-formats";
import type { GameState, User } from "./types";
import type { ServerGameEvent } from "./protocol";
import { roomSnapshot } from "./protocol";
import { MAX_CURRENT_INPUT_LENGTH, requireRoomItems } from "./validation";

export type GameEvent =
    | { type: "room:join"; player: User }
    | {
          type: "room:leave";
          playerId: string;
          reason: "disconnect" | "room_leave";
      }
    | {
          type: "game:start";
          playerId: string;
          gameId: string;
          gameDuration: number;
      }
    | { type: "word:success"; playerId: string; submission?: WordSubmission }
    | { type: "hint:update"; playerId: string; length: number }
    | { type: "player:rename"; playerId: string; displayName: string }
    | { type: "currentInput"; playerId: string; input: unknown }
    | { type: "deadline" };

export type GameRules = {
    allowSpectatorStart: boolean;
    allowCountdownPass: boolean;
    clearInputOnStop: boolean;
};
export const DEFAULT_GAME_RULES: GameRules = {
    allowSpectatorStart: true,
    allowCountdownPass: true,
    clearInputOnStop: false,
};
export type ItemSelection = {
    playerId: string;
    itemIndex: number;
    previousIndex?: number;
    source: "recommendation" | "random";
    rejectedRecommendedIndex?: number;
};

export type GameContext = {
    now: number;
    random: () => number;
    rules: GameRules;
    // Optional per-holder recommendation. The core validates its range and
    // falls back to the original random selection for unavailable clients.
    chooseItemIndex?: (
        playerId: string,
        room: GameState["room"],
        previousIndex?: number,
    ) => number | undefined;
    onItemSelected?: (
        selection: ItemSelection,
        room: GameState["room"],
    ) => void;
};
export type Activity = {
    event:
        | "player_joined"
        | "player_left"
        | "game_started"
        | "game_cancelled"
        | "game_finished"
        | "word_passed";
    playerCount: number;
    reason?: "disconnect" | "room_leave";
};
export type GameEffect =
    | { type: "broadcast"; packet: ServerGameEvent }
    | { type: "activity"; activity: Activity };
export type GameResult = { state: GameState; effects: GameEffect[] };

// Set only at game start. A bomb disappears permanently when it explodes.
export const bombsForPlayers = (players: number): number =>
    Math.max(1, Math.ceil(players / 4));

export function canStart(
    state: GameState,
    playerId: string,
    rules: GameRules,
): boolean {
    const room = state.room;
    return (
        !room.isStart &&
        room.users.length >= 2 &&
        (rules.allowSpectatorStart ||
            room.users.some((user) => user.id === playerId))
    );
}

export function nextGameDeadline(state: GameState): number | undefined {
    const deadlines = [
        state.wordAt,
        ...(state.room.bombs?.map((bomb) => bomb.at) ??
            (state.bombAt === undefined ? [] : [state.bombAt])),
    ].filter((at): at is number => at !== undefined);
    return deadlines.length ? Math.min(...deadlines) : undefined;
}

export function applyGameEvent(
    state: GameState,
    event: GameEvent,
    context: GameContext,
): GameResult {
    const effects: GameEffect[] = [];
    const next: GameState = {
        ...state,
        revision: state.revision ?? 0,
        recentItemIndices: state.recentItemIndices?.slice(),
        room: {
            ...state.room,
            users: state.room.users.map((user) => ({ ...user })),
            bombs: state.room.bombs?.map((bomb) => ({ ...bomb })),
            losers: state.room.losers?.map((loser) => ({ ...loser })),
        },
    };
    const room = next.room;
    const broadcast = (packet: ServerGameEvent) =>
        effects.push({ type: "broadcast", packet });
    const activity = (event: Activity["event"], reason?: Activity["reason"]) =>
        effects.push({
            type: "activity",
            activity: { event, playerCount: room.users.length, reason },
        });
    // The focus is authoritative, so every viewer sees the same remote textbox.
    const publishFocus = (failed = false) =>
        broadcast({
            event: "typing:input",
            data: {
                input: room.typingFocusInput ?? "",
                hintLength:
                    room.bombs?.find(
                        (bomb) =>
                            room.users[bomb.holder]?.id ===
                            room.typingFocusPlayerId,
                    )?.hintLength ?? 0,
                ...(room.typingFocusPlayerId
                    ? {
                          playerId: room.typingFocusPlayerId,
                          focusPlayerId: room.typingFocusPlayerId,
                      }
                    : {}),
                ...(failed ? { failed: true } : {}),
            },
        });
    const chooseFocus = () => {
        const holders = [
            ...new Set(
                (room.bombs ?? [])
                    .map((bomb) => room.users[bomb.holder]?.id)
                    .filter((id): id is string => !!id),
            ),
        ];
        room.typingFocusPlayerId = holders.length
            ? holders[index(holders.length)]
            : undefined;
        room.typingFocusInput = "";
        publishFocus();
    };
    const clearInput = (playerId?: string) => {
        if (playerId && playerId !== room.typingFocusPlayerId) return;
        room.typingFocusInput = "";
        publishFocus();
    };
    const snapshot = () =>
        broadcast({
            event: "room:broadcast",
            data: roomSnapshot(room, next.revision),
        });
    const ignored = (): GameResult => ({ state, effects: [] });
    const random = () =>
        Math.max(0, Math.min(1 - Number.EPSILON, context.random()));
    const index = (length: number) => Math.floor(random() * length);
    const itemForHolder = (holder: number, previousIndex?: number) => {
        const playerId = room.users[holder]?.id;
        const preferred = playerId
            ? context.chooseItemIndex?.(playerId, room, previousIndex)
            : undefined;
        const count = room.items.length;
        const indices = Array.from({ length: count }, (_, i) => i);
        // Bound the room-wide exclusion window to the vocabulary size. With
        // tiny rooms, a previously seen word is allowed once no alternative
        // remains, so gameplay and spaced repetition never stall.
        const historyLimit = Math.min(8, Math.max(1, Math.floor(count / 3)));
        const recent = new Set(
            (next.recentItemIndices ?? []).slice(-historyLimit),
        );
        const active = new Set(
            (room.bombs ?? [])
                .map((bomb) => bomb.wordIndex)
                .filter((i): i is number => i !== undefined),
        );
        // Prefer words outside the recent window AND other active bombs.
        // Relax the window first, then active-bomb exclusion when the room is
        // too small. Avoid the previous word whenever at least two exist.
        const fresh = indices.filter(
            (i) => !recent.has(i) && !active.has(i) && i !== previousIndex,
        );
        const inactive = indices.filter(
            (i) => !active.has(i) && i !== previousIndex,
        );
        const different = indices.filter((i) => i !== previousIndex);
        const pool = fresh.length
            ? fresh
            : inactive.length
              ? inactive
              : different.length
                ? different
                : indices;

        const validPreferred =
            typeof preferred === "number" &&
            Number.isInteger(preferred) &&
            preferred >= 0 &&
            preferred < count;
        const acceptedPreferred = validPreferred && pool.includes(preferred);
        const choice = acceptedPreferred ? preferred : pool[index(pool.length)];
        // This history is part of GameState, not Room: spectators do not need
        // it, but replicated checkpoints must preserve it across failover.
        next.recentItemIndices = [
            ...(next.recentItemIndices ?? []),
            choice,
        ].slice(-historyLimit);
        if (playerId) {
            context.onItemSelected?.(
                {
                    playerId,
                    itemIndex: choice,
                    previousIndex,
                    source: acceptedPreferred ? "recommendation" : "random",
                    ...(validPreferred && !acceptedPreferred
                        ? { rejectedRecommendedIndex: preferred }
                        : {}),
                },
                room,
            );
        }
        return choice;
    };
    const bombAt = () => {
        const duration = room.gameDuration;
        const base =
            Number.isInteger(duration) && duration >= 1 && duration <= 2147473
                ? duration
                : 20;
        return context.now + (base + random() * 10) * 1000;
    };
    const syncLegacy = () => {
        const first = room.bombs?.[0];
        room.bombHolder = first?.holder ?? 0;
        room.bombStatus = first?.status ?? 0;
        room.wordIndex = first?.wordIndex;
        next.bombAt = room.bombs?.length
            ? Math.min(...room.bombs.map((bomb) => bomb.at))
            : undefined;
    };
    const reset = () => {
        Object.assign(room, {
            isStart: false,
            gameId: undefined,
            bombStatus: 0,
            bombHolder: 0,
            wordIndex: undefined,
            bombs: undefined,
            losers: undefined,
            typingFocusPlayerId: undefined,
            typingFocusInput: undefined,
        });
        next.wordAt = next.bombAt = undefined;
        next.recentItemIndices = undefined;
        if (context.rules.clearInputOnStop) clearInput();
    };
    const activeBomb = (playerId: string) =>
        room.isStart
            ? room.bombs?.find(
                  (bomb) => room.users[bomb.holder]?.id === playerId,
              )
            : undefined;
    const nextLivingHolder = (holder: number): number => {
        const out = new Set((room.losers ?? []).map((loser) => loser.id));
        for (let offset = 1; offset <= room.users.length; offset++) {
            const candidate = (holder + offset) % room.users.length;
            if (!out.has(room.users[candidate].id)) return candidate;
        }
        return holder;
    };

    switch (event.type) {
        case "room:join":
            if (
                room.isStart ||
                !room.maxPlayers ||
                room.users.length >= room.maxPlayers
            )
                return ignored();
            if (!room.users.some((user) => user.id === event.player.id)) {
                room.users.push({ ...event.player });
                activity("player_joined");
            }
            break;
        case "room:leave":
            if (!room.users.some((user) => user.id === event.playerId))
                return ignored();
            // Keep eliminated players as immutable seats (50% opacity) so
            // holder indices and the final loser list remain stable.
            // Their connection leaving must not interrupt surviving bombs.
            if (
                room.isStart &&
                room.losers?.some((loser) => loser.id === event.playerId)
            )
                return ignored();
            if (room.isStart) {
                activity("game_cancelled", event.reason);
                reset();
                room.users = [];
                broadcast({ event: "game:quited", data: undefined });
            } else
                room.users = room.users.filter(
                    (user) => user.id !== event.playerId,
                );
            activity("player_left", event.reason);
            break;
        case "game:start":
            if (!canStart(state, event.playerId, context.rules))
                return ignored();
            requireRoomItems(room);
            room.gameDuration = event.gameDuration;
            room.gameId = event.gameId;
            room.isStart = true;
            room.losers = [];
            next.recentItemIndices = [];
            const count =
                room.bombCount == null
                    ? bombsForPlayers(room.users.length)
                    : Math.min(
                          4,
                          room.users.length,
                          Math.max(1, Math.floor(room.bombCount)),
                      );
            const initial = index(room.users.length);
            room.bombs = Array.from({ length: count }, (_, id) => ({
                id: String(id),
                holder:
                    (initial + Math.floor((id * room.users.length) / count)) %
                    room.users.length,
                status: 0,
                wordIndex: undefined,
                at: bombAt(),
                turn: 0,
            }));
            next.wordAt = context.now + 3000;
            syncLegacy();
            chooseFocus();
            activity("game_started");
            break;
        case "word:success": {
            const bomb = activeBomb(event.playerId);
            if (
                !bomb ||
                (!context.rules.allowCountdownPass && next.wordAt !== undefined)
            )
                return ignored();
            const item =
                bomb.wordIndex === undefined
                    ? undefined
                    : room.items[bomb.wordIndex];
            const submission = event.submission;
            if (submission) {
                if (
                    !item ||
                    next.wordAt !== undefined ||
                    // Intermediate timer ticks do not end the current turn.
                    // Reject an overdue answer only when the bomb is due to explode.
                    (bomb.status === 4 && context.now >= bomb.at) ||
                    submission.gameId !== room.gameId ||
                    submission.bombId !== bomb.id ||
                    submission.turn !== bomb.turn ||
                    submission.format !==
                        getOnlineStudyFormat(
                            item,
                            room.items,
                            room.disabledFormats,
                        )
                )
                    return ignored();
                if (
                    submission.format === "typing" &&
                    submission.value !== getTypingAnswer(item)
                )
                    return ignored();
                if (submission.format === "multiple_choice") {
                    const options = onlineChoiceOptions(
                        item,
                        room.items,
                        submission.gameId,
                        bomb.id,
                        bomb.turn,
                        room.distractorConfig,
                    );
                    if (options[submission.option] !== item.answer)
                        return ignored();
                }
            } else if (room.disabledFormats?.length) {
                // Older clients have an answerless pass event. Restricted
                // rooms require a submission tied to the current format/turn.
                return ignored();
            }
            // Both flashcard ratings advance identically. The client reports
            // completion only and keeps its self-assessment in learning history.
            bomb.holder = nextLivingHolder(bomb.holder);
            bomb.wordIndex = itemForHolder(bomb.holder, bomb.wordIndex);
            bomb.hintLength = 0;
            bomb.turn++;
            syncLegacy();
            if (room.typingFocusPlayerId === event.playerId) chooseFocus();
            activity("word_passed");
            break;
        }
        case "hint:update": {
            const bomb = activeBomb(event.playerId);
            if (
                !bomb ||
                next.wordAt !== undefined ||
                bomb.wordIndex === undefined
            )
                return ignored();
            const item = room.items[bomb.wordIndex];
            if (
                !item ||
                getOnlineStudyFormat(item, room.items, room.disabledFormats) !==
                    "typing"
            )
                return ignored();
            const answerLength = getTypingAnswer(item)?.length ?? 0;
            if (
                !Number.isInteger(event.length) ||
                event.length < 0 ||
                event.length > answerLength
            )
                return ignored();
            if (bomb.hintLength === event.length) return ignored();
            bomb.hintLength = event.length;
            broadcast({
                event: "hint:updated",
                data: {
                    playerId: event.playerId,
                    bombId: bomb.id,
                    length: event.length,
                },
            });
            // The current viewer receives the hint without disrupting the typed input.
            if (room.typingFocusPlayerId === event.playerId) publishFocus();
            return { state: next, effects };
        }
        case "player:rename": {
            const player = room.users.find(
                (user) => user.id === event.playerId,
            );
            if (!player || player.displayName === event.displayName)
                return ignored();
            player.displayName = event.displayName;
            break;
        }
        case "currentInput": {
            const bomb = activeBomb(event.playerId);
            if (!bomb) return ignored();
            const item =
                bomb.wordIndex === undefined
                    ? undefined
                    : room.items[bomb.wordIndex];
            const canType = item
                ? getOnlineStudyFormat(
                      item,
                      room.items,
                      room.disabledFormats,
                  ) === "typing"
                : !room.disabledFormats?.includes("typing");
            if (!canType) return ignored();
            const raw = event.input;
            const input =
                typeof raw === "string"
                    ? raw
                    : raw &&
                        typeof raw === "object" &&
                        "input" in raw &&
                        typeof raw.input === "string"
                      ? raw.input
                      : null;
            if (input === null) return ignored();
            const value = input.slice(0, MAX_CURRENT_INPUT_LENGTH);
            const failed =
                typeof raw === "object" &&
                raw !== null &&
                "failed" in raw &&
                raw.failed === true;

            // A new typist may claim the shared view only when its current
            // textbox is blank. Empty packets from other players never steal it.
            if (event.playerId !== room.typingFocusPlayerId) {
                if (!value || room.typingFocusInput) return ignored();
                room.typingFocusPlayerId = event.playerId;
            }
            room.typingFocusInput = value;
            publishFocus(failed);
            // Typing updates have their own lightweight packet rather than
            // broadcasting the entire room on each keypress.
            return { state: next, effects };
        }
        case "deadline": {
            if (!room.isStart) return ignored();
            let due = false;
            if (next.wordAt !== undefined && next.wordAt <= context.now) {
                due = true;
                next.wordAt = undefined;
                for (const bomb of room.bombs ?? []) {
                    bomb.wordIndex = itemForHolder(bomb.holder);
                    bomb.hintLength = 0;
                }
                clearInput();
            }
            // Independent bomb timers. A loser can only be counted once:
            // if they hold other bombs, those bombs move to the next survivor.
            for (const bomb of [...(room.bombs ?? [])]) {
                if (bomb.at > context.now) continue;
                due = true;
                if (bomb.status === 4) {
                    const loser = room.users[bomb.holder];
                    if (
                        loser &&
                        !room.losers?.some((item) => item.id === loser.id)
                    ) {
                        room.losers?.push({
                            id: loser.id,
                            displayName: loser.displayName,
                        });
                    }
                    room.bombs = room.bombs?.filter(
                        (item) => item.id !== bomb.id,
                    );
                    for (const other of room.bombs ?? []) {
                        if (other.holder === bomb.holder) {
                            other.holder = nextLivingHolder(other.holder);
                            other.turn++;
                            other.wordIndex = itemForHolder(
                                other.holder,
                                other.wordIndex,
                            );
                            other.hintLength = 0;
                        }
                    }
                    if (loser?.id === room.typingFocusPlayerId) chooseFocus();
                } else {
                    bomb.status++;
                    bomb.at = bombAt();
                }
            }
            if (!due) return ignored();
            if (!room.bombs?.length) {
                const losers = room.losers ?? [];
                const last = losers[losers.length - 1];
                broadcast({
                    event: "game:end",
                    data: {
                        holderUserId: last?.id ?? "",
                        holderDisplayName: last?.displayName,
                        losers,
                    },
                });
                activity("game_finished");
                reset();
                room.users = [];
            } else {
                syncLegacy();
                if (
                    !room.bombs?.some(
                        (bomb) =>
                            room.users[bomb.holder]?.id ===
                            room.typingFocusPlayerId,
                    )
                )
                    chooseFocus();
            }
            break;
        }
    }
    if (
        JSON.stringify({ ...next, revision: undefined }) !==
        JSON.stringify({ ...state, revision: undefined })
    )
        next.revision = (state.revision ?? 0) + 1;
    snapshot();
    return { state: next, effects };
}
