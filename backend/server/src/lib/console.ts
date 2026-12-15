import { ClientError } from "../../../shared/validation";
import { incidentCode } from "../../../shared/incident-reporting";
import { reportNodeIncident } from "./incidents";
import { capturePostHogEvent } from "./posthog";
import { capturePostHogLog } from "./posthogLogs";
import { logErrorToFile, logToFile } from "./fileLogger";
import { renderDashboard, type DashboardSnapshot } from "./console/renderer";
import {
    appendActivity,
    authFailureActivity,
    type ConsoleActivity,
} from "./console/activity";

type ConsolePlayer = {
    id: string;
    displayName?: string;
};

type ConsoleRoom = {
    id: string;
    players: ConsolePlayer[];
    isStart: boolean;
    bombHolder?: number;
    bombHolders?: number[];
};

type ServerState = {
    rooms: ConsoleRoom[];
};

type EventContext = "ROOM" | "GAME" | "SERVER" | "ERROR";
type LogMetadata = Record<string, unknown>;
type LatencySample = { at: number; value: number };

const isInteractive = Boolean(process.stdout.isTTY);
const recentEvents: ConsoleActivity[] = [];
const latencySamples: LatencySample[] = [];
const roomIssues = new Map<string, number>();
const MAX_ACTIVITY = 12;

let state: ServerState = { rooms: [] };
let renderScheduled = false;
let animationTimer: NodeJS.Timeout | undefined;
let snapshotProvider: (() => DashboardSnapshot) | undefined;
let listenPort = 0;
let lastFrame = "";
export const setConsoleSnapshotProvider = (
    provider: () => DashboardSnapshot,
) => {
    snapshotProvider = provider;
};

const renderState = () => {
    renderScheduled = false;
    if (!isInteractive) return;
    const frame = renderDashboard({
        width: process.stdout.columns ?? 80,
        height: process.stdout.rows ?? 24,
        now: Date.now(),
        uptime: process.uptime(),
        port: listenPort,
        rooms: state.rooms,
        events: recentEvents,
        latencySamples,
        roomIssues,
        snapshot: snapshotProvider?.(),
        color: !("NO_COLOR" in process.env) && process.env.TERM !== "dumb",
    });
    if (frame === lastFrame) return;
    lastFrame = frame;
    // Repaint in place without clearing the entire terminal before each frame.
    process.stdout.write(
        "\x1b[H" +
            frame
                .split("\n")
                .map((line) => "\x1b[2K" + line)
                .join("\n") +
            "\x1b[J",
    );
};

const scheduleRender = () => {
    if (!isInteractive || renderScheduled) return;
    renderScheduled = true;
    setImmediate(renderState);
};

export const setServerState = (nextState: ServerState) => {
    state = nextState;

    if (isInteractive) {
        scheduleRender();
        return;
    }

    const players = state.rooms.reduce(
        (total, room) => total + room.players.length,
        0,
    );
    const games = state.rooms.filter((room) => room.isStart).length;
    console.log(
        `[STATE] rooms=${state.rooms.length} players=${players} games=${games}`,
    );
};

export const recordLatencySample = (latencyMs: number) => {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return;
    latencySamples.push({ at: Date.now(), value: latencyMs });
    if (latencySamples.length > 30) latencySamples.shift();
    scheduleRender();
};

const recordLocalEvent = (
    context: Exclude<EventContext, "ERROR">,
    message: string,
    metadata?: LogMetadata,
) => {
    logToFile(context, message, metadata);

    if (
        (context === "SERVER" &&
            (message === "client connected" ||
                message === "client disconnected")) ||
        (context === "ROOM" && message.startsWith("authenticated "))
    ) {
        return;
    }

    appendActivity(
        recentEvents,
        { context, message, at: Date.now() },
        MAX_ACTIVITY,
    );

    if (isInteractive) scheduleRender();
    else console.log(`> [${context}] ${message}`);
};

// Writes to backend/server/logs/server.log and the local server console only.
// Unlike logEvent, this intentionally does not send anything to PostHog.
export const logLocalEvent = (
    context: Exclude<EventContext, "ERROR">,
    message: string,
    metadata?: LogMetadata,
) => {
    recordLocalEvent(context, message, metadata);
};

export const logEvent = (
    context: Exclude<EventContext, "ERROR">,
    message: string,
    metadata?: LogMetadata,
) => {
    recordLocalEvent(context, message, metadata);
    capturePostHogLog("INFO", context, message, metadata);
};

/** Auth rejections are local errors, not automatic operational incidents.
 * Preserve one JSON record per failure for Better Stack and correlation. */
export const logLocalAuthFailure = (record: LogMetadata) => {
    logErrorToFile("authentication_failed", undefined, {
        ...record,
        level: "error",
    });
    const event = authFailureActivity(record, Date.now());
    appendActivity(recentEvents, event, MAX_ACTIVITY);
    if (isInteractive) scheduleRender();
    else
        console.error(
            `[ERROR] ${event.message}${event.diagnosticId ? " · " + event.diagnosticId : ""}`,
        );
};

export const logError = (
    message: string,
    error?: unknown,
    metadata?: LogMetadata,
) => {
    logErrorToFile(message, error, metadata);
    // Keep detailed diagnostics on the local server; remote errors contain
    // no room/user identifiers, raw messages or stacks.
    if (!(error instanceof ClientError)) {
        const code = incidentCode(error);
        capturePostHogLog("ERROR", "ERROR", "Server operation failed", {
            error_code: code,
        });
        capturePostHogEvent("server_error", { error_name: code });
        void reportNodeIncident("operation", error);
    }

    const roomId = metadata?.roomId;
    if (isInteractive && typeof roomId === "string" && roomId.length > 0) {
        roomIssues.set(roomId, Date.now() + 60_000);
    }

    appendActivity(
        recentEvents,
        { context: "ERROR", message, at: Date.now() },
        MAX_ACTIVITY,
    );

    if (isInteractive) {
        scheduleRender();
    } else {
        console.error(`[ERROR] ${message}`);
        if (error) console.error(error);
    }
};

export const startConsole = (port: number) => {
    listenPort = port;
    if (isInteractive && !animationTimer) {
        animationTimer = setInterval(() => {
            for (const [roomId, expiresAt] of roomIssues) {
                if (expiresAt <= Date.now()) roomIssues.delete(roomId);
            }
            scheduleRender();
        }, 1000);
        animationTimer.unref();
        process.stdout.on("resize", scheduleRender);
    }

    if (isInteractive) renderState();
    logEvent("SERVER", `listening on :${port}`);
};
