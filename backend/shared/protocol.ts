import type { AuthPhase } from "./authDiagnostics";
import type { WordSubmission } from "./study-formats";
import type { Room, GameLoser } from "./types";
export type ClientPayloads = {
    "game:command": import("./distributed/types").Command;
    "cluster:ping": undefined;
    "auth:response": {
        jwtToken: string;
        displayName: string;
        sessionToken?: string;
        expectedInstance?: string;
    };
    "room:join": undefined;
    "room:leave": { requestId: string } | undefined;
    "game:start": undefined;
    "word:success": WordSubmission | undefined;
    "item:recommend": { itemId: string };
    "hint:update": { length: number };
    currentInput: string | { input: string; failed: true };
    "health:ping": string;
    "health:database": string;
    ping: undefined;
};
export type WireRoom = Omit<
    Room,
    "password" | "bombHolder" | "bombStatus" | "wordIndex" | "bombs"
> & {
    revision: number;
    bombs: NonNullable<Room["bombs"]>;
};
export type ServerPayloads = {
    connect: { id: string };
    "auth:request": undefined;
    "auth:session": { id: string };
    "room:leave:ack": { requestId: string };
    "room:broadcast": WireRoom;
    "typing:input": {
        input: string;
        failed?: boolean;
        playerId?: string;
        focusPlayerId?: string;
        hintLength?: number;
    };
    "hint:updated": { playerId: string; bombId: string; length: number };
    "game:end": {
        losers: GameLoser[];
    };
    "game:quited": undefined;
    "health:pong": string;
    "health:database-result": {
        requestId: string;
        ok: boolean;
        latencyMs: number | null;
    };
    pong: undefined;
    error: {
        message: string;
        code?: string;
        retryable?: boolean;
        diagnosticId?: string;
        phase?: AuthPhase;
    };
};
type Packets<T> = { [K in keyof T]: { event: K; data: T[K] } }[keyof T];
export type ClientGameEvent = Packets<ClientPayloads>;
export type ServerGameEvent = Packets<ServerPayloads>;
export type EventHandlers<T> = {
    [K in keyof T]: T[K] extends undefined ? () => void : (data: T[K]) => void;
};
export function roomSnapshot(room: Room, revision = 0): WireRoom {
    const {
        password: _password,
        bombHolder: _bombHolder,
        bombStatus: _bombStatus,
        wordIndex: _wordIndex,
        bombs = [],
        ...publicRoom
    } = room;
    return { ...publicRoom, revision, bombs };
}
