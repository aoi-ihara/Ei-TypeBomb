"use client";

import {
    answerModeFromFormat,
    getRecognitionChoiceCount,
    getTypingAnswer,
    toLearningAnswerMode,
} from "@/lib/answer-mode";
import { isValidDisplayName } from "../../../../backend/shared/displayName";
import {
    getOnlineStudyFormat,
    onlineChoiceOptions,
    type WordSubmission,
} from "../../../../backend/shared/study-formats";

import { getSignInUrl } from "@/lib/auth/sign-in-url";
import {
    useEffect,
    useLayoutEffect,
    useState,
    useRef,
    useCallback,
    useMemo,
} from "react";
import { useRouter } from "next/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { io } from "@/lib/room/socket";
import {
    connectionError,
    connectionErrorDetails,
    connectionLog,
    isTerminalConnectionError,
} from "@/lib/room/connectionLogger";
import { useBombExplosion } from "@/components/game/BombExplosion";
import GameView from "@/components/game/GameView";
import GameSettings from "@/components/settings/GameSettings";
import { useUserSettings } from "@/components/settings/UserSettingsProvider";
import type { GameNoticeProps } from "@/components/game/GameNotice";
import { Item, LegacyWord, Room, User } from "@/type";
import { getAuthToken, getClientSessionToken } from "@/lib/room/auth";
import {
    getEffectiveClusterServers,
    isTrustedServerUrl,
    resolveServerUrl,
} from "@/lib/room/serverUrl";
import { Position } from "@/type";
import { newPositions } from "@/lib/ui/position";
import posthog from "posthog-js";
import { gameFormat, captureGame } from "@/lib/analytics/events/game";
import type { RoomVisibility } from "@/type";
import { legacyWireWordsToItems } from "@/lib/item";
import {
    loadPlaygroundMemory,
    startMemorySync,
} from "@/lib/playground/memory-client";
import type {
    RecallObservation,
    RecallProgress,
} from "@/lib/playground/memory";
import {
    createRecallDiagnosticTracker,
    trackRecallDiagnostic,
    recallAttemptKey,
    recallStartedDiagnostic,
    completeRecallDiagnostic,
    finishRecallDiagnostic,
    finishRecallDiagnosticForSnapshot,
} from "@/lib/online/recall-diagnostics";
import {
    createOnlineMemorySession,
    loadOnlineGuestMemory,
    nextUnsentOnlineRecommendation,
    onlineSchedulerDiagnostic,
    recordOnlineRecall,
    recordOnlineAnswerModeResult,
    type OnlineMemorySession,
} from "@/lib/online/memory-session";

type Props = {
    clusterServers: string[];
    roomId: string;
    backHref: string;
    visibility: RoomVisibility;
    accountDisplayName?: string | null;
};
type OnlineRoom = Room & { gameId?: string; isStart: boolean; users: User[] };

// Connection internals belong in DevTools, never in student-facing UI.
const CONNECTING_MESSAGE = "接続中…";
const UNAVAILABLE_MESSAGE =
    "現在はプレイできません。時間をおいて再度お試しください。";
const SERVER_FAILOVER_TIMEOUT_MS = 5_000;
const MAX_CURRENT_INPUT_LENGTH = 4096;
// Match the standard timed-hint intervals for this online experiment.
const ONLINE_HINT_DELAYS_MS = [1_000, 1_500, 2_000, 2_500];

export default function Clinet({
    clusterServers,
    roomId: analyticsRoomId,
    backHref,
    visibility,
    accountDisplayName = null,
}: Props) {
    const { bombRef, explode, resetExplosion, explosionLayer } =
        useBombExplosion();
    const [userId, setUserId] = useState<string | null>(null);
    const userIdRef = useRef<string | null>(null);
    const gameNumberRef = useRef(0);
    const activeGameRef = useRef<string | null>(null);
    const lastStartedGameRef = useRef<string | null>(null);
    const gameContext = useMemo(
        () =>
            ({
                mode: "online",
                format: "typing",
                room_id: analyticsRoomId,
                visibility,
            }) as const,
        [analyticsRoomId, visibility],
    );
    const captureQuit = useCallback(() => {
        const gameId = activeGameRef.current;
        if (!gameId) return;
        activeGameRef.current = null;
        captureGame("game_quited", gameContext, { game_id: gameId });
    }, [gameContext]);
    useEffect(() => {
        window.addEventListener("pagehide", captureQuit);
        return () => window.removeEventListener("pagehide", captureQuit);
    }, [captureQuit]);

    const [room, setRoom] = useState<OnlineRoom | null>(null);
    const [serverError, setServerError] = useState<string | null>(null);
    const [users, setUsers] = useState<User[]>([]);
    const [currentItem, setCurrentItem] = useState<Item | null>(null);
    const [currentTurn, setCurrentTurn] = useState<number>(0);
    const [guestDisplayName] = useState(() => {
        if (typeof window === "undefined") return "";
        try {
            return localStorage.getItem("display-name") ?? "";
        } catch {
            return "";
        }
    });
    const displayName =
        isValidDisplayName(accountDisplayName) && accountDisplayName
            ? accountDisplayName
            : isValidDisplayName(guestDisplayName)
              ? guestDisplayName
              : "";
    const [bombStatus, setBombStatus] = useState<number | null>(0);

    const socketRef = useRef<ReturnType<typeof io> | null>(null);
    const onlineMemoryRef = useRef<OnlineMemorySession | null>(null);
    const recallDiagnosticsRef = useRef(createRecallDiagnosticTracker());
    const finishUnansweredRecall = useCallback((reason: string) => {
        const summary = finishRecallDiagnostic(
            recallDiagnosticsRef.current,
            onlineMemoryRef.current,
            reason,
        );
        if (summary) socketRef.current?.emit("learning:diagnostic", summary);
    }, []);
    const lastRecommendationRef = useRef<{
        socket: ReturnType<typeof io>;
        turn: number;
        itemId: string;
    } | null>(null);
    const [authSessionGeneration, setAuthSessionGeneration] = useState(0);
    const memorySyncRef = useRef<ReturnType<typeof startMemorySync> | null>(
        null,
    );
    const [onlineMemoryReady, setOnlineMemoryReady] = useState(0);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const blipAudioRef = useRef<HTMLAudioElement | null>(null);
    const powerupAudioRef = useRef<HTMLAudioElement | null>(null);

    const [isStarted, setIsStarted] = useState<boolean>(false);
    const router = useRouter();
    const [isSpectator, setIsSpectator] = useState<boolean>(false);
    const {
        settings,
        authStatus,
        ready,
        saving,
        error: settingsError,
        setSetting,
    } = useUserSettings();
    const showGameSettings = authStatus === "guest";
    const backgroundMusic = ready && settings.background_musics;
    const soundEffects = ready && settings.sound_effects;
    const [notice, setNotice] = useState<GameNoticeProps>();
    const [result, setResult] = useState<boolean | null>(null);
    const [currentInput, setCurrentInput] = useState("");
    const [hintLengths, setHintLengths] = useState<Record<string, number>>({});
    const [failureCount, setFailureCount] = useState(0);
    const [lostDisplayName, setLostDisplayName] = useState<string | null>();
    const [loserNames, setLoserNames] = useState<string[]>([]);
    const [sharedFocusPlayerId, setSharedFocusPlayerId] = useState<
        string | null
    >(null);
    const viewedHolderIdRef = useRef<string | null>(null);
    const [userPositions, setUserPositions] = useState<Position[]>(
        Array.from({ length: 6 }, () => ({
            x: 0,
            y: 0,
            w: 24,
            h: 24,
            opacity: 0,
        })),
    );

    // A room uses the very same memory rows (or guest localStorage key) as
    // Playground, but starts its own transient per-player scheduling session.
    const memoryRoomId = room?.id;
    useEffect(() => {
        if (!room || !memoryRoomId) return;
        let cancelled = false;
        const itemIds = (room.items ?? []).map((item) => item.id);
        const load = async () => {
            const result = await loadPlaygroundMemory(memoryRoomId, itemIds);
            if (cancelled) return;
            if (result.error) {
                console.error("Online memory load failed", result.error);
                return; // Keep the game's random fallback rather than overwriting data.
            }
            const memory = result.userId
                ? result.memoryByItem
                : loadOnlineGuestMemory(memoryRoomId, itemIds);
            const sync = result.userId
                ? startMemorySync(
                      result.userId,
                      memoryRoomId,
                      "online",
                      !result.persistenceDisabled,
                  )
                : null;
            memorySyncRef.current = sync;
            sync?.queue.restore(memory, new Set(itemIds));
            const items = room.items ?? [];
            const modes = items.map(
                (item) =>
                    [
                        item.id,
                        answerModeFromFormat(
                            getOnlineStudyFormat(
                                item,
                                items,
                                room.disabledFormats,
                            ),
                        ),
                    ] as const,
            );
            const choiceCount = getRecognitionChoiceCount(
                modes.some(([, mode]) => mode === "card")
                    ? "card"
                    : "selection",
                new Set(
                    items
                        .map(({ answer }) => answer)
                        .filter((answer) => answer.trim()),
                ).size,
            );
            const session = createOnlineMemorySession(
                memoryRoomId,
                itemIds,
                result.userId,
                memory,
                Object.fromEntries(
                    modes.map(([id, mode]) => [id, toLearningAnswerMode(mode)]),
                ),
                choiceCount,
                sync ? (value) => sync.queue.enqueue(value) : undefined,
            );
            onlineMemoryRef.current = session;
            setOnlineMemoryReady((n) => n + 1);
        };
        void load().catch((error) => {
            if (!cancelled) console.error("Online memory load failed", error);
        });
        return () => {
            cancelled = true;
            memorySyncRef.current?.stop();
            memorySyncRef.current = null;
            if (onlineMemoryRef.current?.roomId === memoryRoomId)
                onlineMemoryRef.current = null;
        };
        // Room snapshots are replaced on each broadcast; only a new room identity
        // should reset the learning session and reload its memory.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [memoryRoomId]);

    const publishOnlineRecommendation = useCallback(() => {
        const session = onlineMemoryRef.current;
        const socket = socketRef.current;
        if (!session || !socket) return;
        const last = lastRecommendationRef.current;
        const recommendation = nextUnsentOnlineRecommendation(
            session,
            last?.socket === socket ? last : null,
        );
        if (!recommendation) return;
        // Diagnostic data stays in server logs, not PostHog.
        socket.emit(
            "learning:diagnostic",
            onlineSchedulerDiagnostic(
                session,
                "recommendation",
                recommendation.itemId,
            ),
        );
        socket.emit("item:recommend", { itemId: recommendation.itemId });
        lastRecommendationRef.current = { socket, ...recommendation };
    }, []);

    const isOnlineParticipant = Boolean(
        userId && users.some((player) => player.id === userId),
    );
    useEffect(() => {
        if (!isOnlineParticipant) {
            // The server discards a player's pending recommendation on leave.
            // Reset the client-side deduplication state so rejoining can send
            // a fresh recommendation even when the socket and turn are reused.
            lastRecommendationRef.current = null;
            return;
        }
        if (!room?.id) return;
        if (onlineMemoryRef.current?.roomId !== room.id) return;
        publishOnlineRecommendation();
    }, [
        room?.id,
        isOnlineParticipant,
        onlineMemoryReady,
        authSessionGeneration,
        publishOnlineRecommendation,
    ]);

    useEffect(() => {
        blipAudioRef.current = new Audio("/Blip_select_8.wav");
        powerupAudioRef.current = new Audio("/Powerup_1.wav");

        const configuredServers = getEffectiveClusterServers(clusterServers);
        const primaryUrl = configuredServers[0] ?? resolveServerUrl();
        const sessionTokenPromise = getClientSessionToken().catch(() => {
            connectionError(
                "AUTH",
                "Unable to obtain client session credentials",
                {
                    code: "SESSION_CREDENTIALS_UNAVAILABLE",
                },
            );
            return null;
        });
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
        let disposed = false;
        const secondaryUrl = configuredServers.length
            ? configuredServers[1]
            : process.env.NEXT_PUBLIC_SECONDARY_SERVER_URL;
        const fallbackUrl = configuredServers.length
            ? configuredServers[2]
            : process.env.NEXT_PUBLIC_FALLBACK_SERVER_URL;
        const distributed =
            configuredServers.length > 0 ||
            process.env.NEXT_PUBLIC_DISTRIBUTED_ROOMS === "true";

        let selected = false;
        let firstSnapshotCaptured = false;
        let failoverStarted = false;
        let secondaryUnavailable = false;
        let primaryTimer: ReturnType<typeof setTimeout> | null = null;
        let secondaryTimer: ReturnType<typeof setTimeout> | null = null;
        let noticeTimer: ReturnType<typeof setTimeout> | null = null;
        let disconnectNoticeTimer: ReturnType<typeof setTimeout> | null = null;
        const cancelDisconnectNotice = () => {
            if (disconnectNoticeTimer) clearTimeout(disconnectNoticeTimer);
            disconnectNoticeTimer = null;
        };

        const showNotice = (nextNotice: Omit<GameNoticeProps, "visible">) => {
            if (noticeTimer) clearTimeout(noticeTimer);

            setNotice({
                ...nextNotice,
                visible: true,
            });

            noticeTimer = setTimeout(() => {
                setNotice((current) =>
                    current ? { ...current, visible: false } : undefined,
                );
                noticeTimer = null;
            }, 5000);
        };

        type ServerTier = "primary" | "secondary" | "fallback";
        type Candidate = {
            socket: ReturnType<typeof io>;
            ready: boolean;
            url: string | undefined;
            tier: ServerTier;
            startedAt: number;
        };

        const primarySocket = io(primaryUrl, {
            clusterServers: configuredServers,
            sessionTokenPromise,
            reconnection: false,
            timeout: SERVER_FAILOVER_TIMEOUT_MS,
        });
        const primaryCandidate: Candidate = {
            socket: primarySocket,
            ready: false,
            url: primaryUrl,
            tier: "primary",
            startedAt: performance.now(),
        };

        let secondaryCandidate: Candidate | null = null;
        let fallbackCandidate: Candidate | null = null;

        const authenticate = async (candidate: Candidate) => {
            const socket = candidate.socket;
            let authToken: string | null | undefined;
            let sessionToken: string | null | undefined;
            try {
                [authToken, sessionToken] = await Promise.all([
                    getAuthToken(),
                    sessionTokenPromise,
                ]);
            } catch (error) {
                if (disposed || socketRef.current !== socket) return;
                connectionError(
                    "AUTH",
                    "Unable to retrieve authentication credentials",
                    {
                        server: candidate.url,
                        tier: candidate.tier,
                        ...connectionErrorDetails(error),
                    },
                );
                setServerError(UNAVAILABLE_MESSAGE);
                return;
            }
            if (!selected || socketRef.current !== socket || disposed) return;
            if (!authToken || !sessionToken) {
                connectionError(
                    "AUTH",
                    "Authentication credentials are unavailable",
                    {
                        server: candidate.url,
                        tier: candidate.tier,
                        code: "JWT_MISSING",
                        phase: !authToken ? "room_token" : "session_token",
                        reason: !authToken
                            ? "room_token_missing"
                            : "session_token_missing",
                    },
                );
                setServerError(UNAVAILABLE_MESSAGE);
                return;
            }

            // Never disclose the authentication token to an untrusted origin.
            if (
                !isTrustedServerUrl(
                    candidate.url,
                    primaryUrl,
                    configuredServers,
                )
            ) {
                connectionError(
                    "AUTH",
                    "Untrusted authentication destination blocked",
                    {
                        server: candidate.url,
                        tier: candidate.tier,
                    },
                );
                setServerError(UNAVAILABLE_MESSAGE);
                return;
            }

            if (!distributed)
                connectionLog("AUTH", "Sending authentication request", {
                    server: candidate.url,
                    tier: candidate.tier,
                });
            socket.emit("auth:response", {
                jwtToken: authToken,
                sessionToken,
                displayName: displayName,
            });
        };

        const clearPrimaryTimer = () => {
            if (!primaryTimer) return;
            clearTimeout(primaryTimer);
            primaryTimer = null;
        };

        const clearSecondaryTimer = () => {
            if (!secondaryTimer) return;
            clearTimeout(secondaryTimer);
            secondaryTimer = null;
        };

        const selectCandidate = (candidate: Candidate) => {
            if (selected) return;

            selected = true;
            clearPrimaryTimer();
            clearSecondaryTimer();
            socketRef.current = candidate.socket;

            for (const other of [
                primaryCandidate,
                secondaryCandidate,
                fallbackCandidate,
            ]) {
                if (other && other.socket !== candidate.socket) {
                    other.socket.disconnect();
                }
            }

            const connectionTimeMs = Math.round(
                performance.now() - candidate.startedAt,
            );

            if (candidate.tier === "primary") {
                if (!distributed)
                    connectionLog("CONNECTED", "Connected to primary server", {
                        server: candidate.url,
                        tier: candidate.tier,
                        durationMs: connectionTimeMs,
                    });
                posthog.capture("server_connected", {
                    server: "primary",
                    connection_time_ms: connectionTimeMs,
                });
            } else if (candidate.tier === "secondary") {
                if (!distributed)
                    connectionLog("FALLBACK", "Switching to secondary server", {
                        server: candidate.url,
                        tier: candidate.tier,
                        durationMs: connectionTimeMs,
                        reason: "primary_unreachable",
                    });
                posthog.capture("server_connected", {
                    server: "secondary",
                    connection_time_ms: connectionTimeMs,
                });
                if (process.env.NEXT_PUBLIC_DEVELOPER_MODE === "true") {
                    showNotice({
                        iconName: "serverOff",
                        title: "セカンダリサーバーに切り替えました",
                        description:
                            "プライマリサーバーに接続できなかったため、セカンダリサーバーを使用しています。",
                    });
                }
            } else {
                if (!distributed)
                    connectionLog("FALLBACK", "Switching to fallback server", {
                        server: candidate.url,
                        tier: candidate.tier,
                        durationMs: connectionTimeMs,
                        reason: "higher_priority_servers_unreachable",
                    });
                posthog.capture("server_connected", {
                    server: "fallback",
                    connection_time_ms: connectionTimeMs,
                });
                if (process.env.NEXT_PUBLIC_DEVELOPER_MODE === "true") {
                    showNotice({
                        iconName: "serverOff",
                        title: "フォールバックサーバーに切り替えました",
                        description:
                            "プライマリとセカンダリに接続できなかったため、フォールバックサーバーを使用しています。",
                    });
                }
            }

            if (candidate.ready) {
                void authenticate(candidate);
            }
        };

        const maybeSelectFallback = () => {
            if (
                selected ||
                !secondaryUnavailable ||
                !fallbackCandidate?.ready
            ) {
                return;
            }

            selectCandidate(fallbackCandidate);
        };

        const markSecondaryUnavailable = () => {
            if (selected || secondaryUnavailable) return;

            secondaryUnavailable = true;
            clearSecondaryTimer();
            secondaryCandidate?.socket.disconnect();
            maybeSelectFallback();
        };

        const attachSocketListeners = (candidate: Candidate) => {
            const { socket } = candidate;
            const retrySelectedConnection = () => {
                if (distributed) return;
                if (
                    disposed ||
                    !selected ||
                    socketRef.current !== socket ||
                    reconnectTimer
                )
                    return;
                reconnectTimer = setTimeout(() => {
                    reconnectTimer = null;
                    if (
                        !disposed &&
                        socketRef.current === socket &&
                        !socket.connected
                    ) {
                        socket.connect();
                    }
                }, 1_000);
            };

            socket.on("disconnect", () => {
                if (!selected || socketRef.current !== socket || disposed)
                    return;
                if (!distributed)
                    connectionLog("CONNECTION", "Transport disconnected", {
                        server: candidate.url,
                        tier: candidate.tier,
                        visibility: document.visibilityState,
                    });
                cancelDisconnectNotice();
                // Sleeping tabs may suspend the heartbeat and transport. Keep
                // transient background recovery silent; show errors only if a
                // foreground reconnection remains unsuccessful.
                disconnectNoticeTimer = setTimeout(
                    () => {
                        disconnectNoticeTimer = null;
                        if (
                            !disposed &&
                            socketRef.current === socket &&
                            !socket.connected &&
                            document.visibilityState === "visible"
                        )
                            setServerError(CONNECTING_MESSAGE);
                    },
                    document.visibilityState === "hidden" ? 6000 : 3000,
                );
                retrySelectedConnection();
            });
            socket.on("connect_error", (error: unknown) => {
                if (!distributed)
                    connectionError("CONNECTION", "Socket connection failed", {
                        server: candidate.url,
                        tier: candidate.tier,
                        ...connectionErrorDetails(error),
                    });
                if (selected) {
                    retrySelectedConnection();
                    return;
                }

                if (candidate.tier === "primary") {
                    startFailover();
                } else if (candidate.tier === "secondary") {
                    markSecondaryUnavailable();
                }
            });

            socket.on(
                "error",
                (
                    error: {
                        message?: unknown;
                        retryable?: boolean;
                        code?: string;
                    } | null,
                ) => {
                    if (!selected || socketRef.current !== socket) return;
                    const authFailed = error?.code === "AUTH_FAILED";
                    const terminal = isTerminalConnectionError(error);
                    if (!distributed)
                        connectionError(
                            authFailed ? "AUTH" : "CONNECTION",
                            authFailed
                                ? "Authentication failed"
                                : "Server returned an error",
                            {
                                server: candidate.url,
                                tier: candidate.tier,
                                ...connectionErrorDetails(error),
                            },
                        );
                    if (terminal) cancelDisconnectNotice();
                    setServerError(
                        terminal ? UNAVAILABLE_MESSAGE : CONNECTING_MESSAGE,
                    );
                },
            );

            socket.on(
                "room:broadcast",
                (
                    newRoom: Room & {
                        gameId?: string;
                        words?: LegacyWord[];
                        migrating?: boolean;
                        users: User[];
                        isStart: boolean;
                        bombHolder: number;
                        wordIndex: number;
                        bombStatus: number;
                    },
                ) => {
                    if (!selected || socketRef.current !== socket) return;
                    if (!firstSnapshotCaptured) {
                        firstSnapshotCaptured = true;
                        posthog.capture("game_first_snapshot_received", {
                            snapshot_time_ms: Math.round(
                                performance.now() - candidate.startedAt,
                            ),
                            migrating: newRoom.migrating === true,
                            tier: candidate.tier,
                        });
                    }
                    cancelDisconnectNotice();
                    setServerError(
                        newRoom.migrating ? CONNECTING_MESSAGE : null,
                    );
                    const normalizedItems =
                        newRoom.items ?? legacyWireWordsToItems(newRoom.words);
                    const normalizedRoom: OnlineRoom = {
                        ...newRoom,
                        items: normalizedItems,
                    };
                    const summary = finishRecallDiagnosticForSnapshot(
                        recallDiagnosticsRef.current,
                        onlineMemoryRef.current,
                        normalizedRoom,
                        userIdRef.current,
                    );
                    if (summary) socket.emit("learning:diagnostic", summary);
                    setRoom(normalizedRoom);
                    setHintLengths(
                        Object.fromEntries(
                            (newRoom.bombs ?? [])
                                .map((bomb) => [bomb.id, bomb.hintLength ?? 0])
                                .filter(([id]) => !!id),
                        ),
                    );
                    setUsers(
                        newRoom.users.map((item) => {
                            return {
                                id: item.id,
                                displayName: item.displayName,
                            };
                        }),
                    );
                    if (
                        newRoom.isStart &&
                        newRoom.gameId &&
                        newRoom.users.some(
                            (user) => user.id === userIdRef.current,
                        ) &&
                        lastStartedGameRef.current !== newRoom.gameId
                    ) {
                        captureQuit();
                        lastStartedGameRef.current = newRoom.gameId;
                        activeGameRef.current = newRoom.gameId;
                        gameNumberRef.current += 1;
                        captureGame("game_started", gameContext, {
                            game_id: newRoom.gameId,
                            player_count: newRoom.users.length,
                            game_number: gameNumberRef.current,
                        });
                    }
                    setIsStarted(newRoom.isStart);
                    setCurrentTurn(newRoom.bombHolder);
                    if (newRoom.wordIndex !== undefined) {
                        setCurrentItem(
                            normalizedItems[newRoom.wordIndex] ?? null,
                        );
                    } else {
                        setCurrentItem(null);
                    }
                    setBombStatus(newRoom.bombStatus);
                    const sharedPlayerId =
                        newRoom.typingFocusPlayerId ??
                        newRoom.users[
                            newRoom.bombs?.[0]?.holder ?? newRoom.bombHolder
                        ]?.id ??
                        null;
                    setSharedFocusPlayerId(sharedPlayerId);
                    viewedHolderIdRef.current = sharedPlayerId;
                    setCurrentInput(newRoom.typingFocusInput ?? "");
                    setUserPositions((previous) =>
                        newPositions(newRoom.users, previous),
                    );
                },
            );

            socket.on(
                "typing:input",
                ({
                    input,
                    failed,
                    focusPlayerId,
                }: {
                    input: string;
                    failed?: boolean;
                    focusPlayerId?: string;
                }) => {
                    if (!selected || socketRef.current !== socket) return;
                    // The server arbitrates the single shared display across typists.
                    // All observers follow the same focus, not their own packet timing.
                    if (focusPlayerId) {
                        viewedHolderIdRef.current = focusPlayerId;
                        setSharedFocusPlayerId(focusPlayerId);
                    }
                    setCurrentInput(input);
                    if (failed) setFailureCount((count) => count + 1);
                },
            );

            socket.on(
                "hint:updated",
                ({ bombId, length }: { bombId: string; length: number }) => {
                    if (!selected || socketRef.current !== socket) return;
                    setHintLengths((current) => ({
                        ...current,
                        [bombId]: length,
                    }));
                },
            );

            socket.on("game:quited", () => {
                if (!selected || socketRef.current !== socket) return;
                finishUnansweredRecall("game_cancelled");
                showNotice({
                    iconName: "globeOff",
                    title: "接続が切れました",
                    description: "プレイヤーが退出しました。",
                });
                connectionLog("CONNECTION", "Player exited the room", {
                    reason: "player_left",
                });
                captureQuit();
            });

            socket.on(
                "cluster:recovery-started",
                ({
                    recoveryId,
                    fromDepth,
                    detectionHeartbeatAgeMs,
                }: {
                    recoveryId: string;
                    fromDepth: number;
                    detectionHeartbeatAgeMs: number;
                }) => {
                    if (!selected || socketRef.current !== socket) return;
                    posthog.capture("connection_recovery_started", {
                        recovery_id: recoveryId,
                        from_depth: fromDepth,
                        detection_heartbeat_age_ms: detectionHeartbeatAgeMs,
                    });
                },
            );

            socket.on(
                "cluster:recovery-failed",
                ({ code }: { code?: string }) => {
                    if (!selected || socketRef.current !== socket) return;
                    // The "error" event that follows sets the failed state.
                    posthog.capture("connection_recovery_failed", {
                        code,
                    });
                },
            );

            socket.on(
                "cluster:recovered",
                (diagnostics: {
                    snapshotRecoveryMs: number;
                    recoveryId?: string;
                    snapshotBeforeAuth?: boolean;
                    detectionHeartbeatAgeMs?: number;
                    fromDepth?: number;
                    toDepth?: number;
                    retryWaitMs?: number;
                    routeMs?: number;
                    routeCalls?: number;
                    reportMs?: number;
                    reportCalls?: number;
                    serverReadMs?: number;
                    serverProbeMs?: number;
                    serverPromoteMs?: number;
                    serverResumeMs?: number;
                    serverAuthMs?: number;
                    serverTotalMs?: number;
                    serverResumeReadMs?: number;
                    serverResumeOpenMs?: number;
                    socketHandshakeMs?: number;
                    socketCalls?: number;
                    authenticationMs?: number;
                    snapshotAfterAuthMs?: number;
                    migrationWaitMs?: number;
                }) => {
                    if (!selected || socketRef.current !== socket) return;
                    const { snapshotRecoveryMs, ...phases } = diagnostics;
                    const timingProperties = Object.fromEntries(
                        Object.entries(phases).map(([key, value]) => [
                            // Keep the existing event name for backwards
                            // compatibility; new phase properties are additive.
                            key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
                            typeof value === "number"
                                ? Math.round(value)
                                : value,
                        ]),
                    );
                    posthog.capture("connection_snapshot_recovered", {
                        snapshot_recovery_time_ms: snapshotRecoveryMs,
                        ...timingProperties,
                    });
                },
            );

            socket.on("auth:session", ({ id }: { id: string }) => {
                if (!selected || socketRef.current !== socket) return;
                if (!distributed)
                    connectionLog("AUTH", "Authentication succeeded", {
                        server: candidate.url,
                        tier: candidate.tier,
                        durationMs: Math.round(
                            performance.now() - candidate.startedAt,
                        ),
                    });
                setServerError(null);
                setUserId(id);
                userIdRef.current = id;
                // A reconnect may use the same socket/user ID. Resend once on
                // successful reauthentication, never on every room snapshot.
                lastRecommendationRef.current = null;
                setAuthSessionGeneration((previous) => previous + 1);
                const memorySession = onlineMemoryRef.current;
                if (memorySession) {
                    const registration = recallStartedDiagnostic(
                        recallDiagnosticsRef.current,
                        memorySession,
                    );
                    if (registration)
                        socket.emit("learning:diagnostic", registration);
                }
            });

            socket.on("auth:request", () => {
                candidate.ready = true;

                if (!selected) {
                    if (candidate.tier === "primary") {
                        selectCandidate(candidate);
                    } else if (candidate.tier === "secondary") {
                        selectCandidate(candidate);
                    } else {
                        maybeSelectFallback();
                    }
                    return;
                }

                if (socketRef.current === socket) {
                    void authenticate(candidate);
                }
            });

            socket.on(
                "game:end",
                ({
                    holderUserId,
                    holderDisplayName,
                    losers,
                }: {
                    holderUserId: string;
                    holderDisplayName?: string;
                    losers?: { id: string; displayName?: string }[];
                }) => {
                    if (!selected || socketRef.current !== socket) return;
                    explode();
                    const didLose = losers
                        ? losers.some((loser) => loser.id === userIdRef.current)
                        : userIdRef.current === holderUserId;
                    finishUnansweredRecall(didLose ? "exploded" : "game_ended");
                    setResult(didLose);
                    void memorySyncRef.current?.queue.flush();
                    setLostDisplayName(holderDisplayName ?? null);
                    setLoserNames(
                        losers?.map(
                            (loser) => loser.displayName ?? "プレイヤー",
                        ) ?? [],
                    );

                    const gameId = activeGameRef.current;
                    if (gameId) {
                        activeGameRef.current = null;
                        const properties = {
                            game_id: gameId,
                            game_number: gameNumberRef.current,
                        };
                        captureGame("game_finished", gameContext, properties);
                        captureGame(
                            didLose ? "game_lost" : "game_won",
                            gameContext,
                            properties,
                        );
                    }
                },
            );
        };

        const startFailover = () => {
            if (selected || failoverStarted) return;

            failoverStarted = true;
            clearPrimaryTimer();
            primarySocket.disconnect();

            if (secondaryUrl && secondaryUrl !== primaryUrl) {
                const socket = io(secondaryUrl, {
                    clusterServers: configuredServers,
                    reconnection: false,
                    timeout: SERVER_FAILOVER_TIMEOUT_MS,
                });
                secondaryCandidate = {
                    socket,
                    ready: false,
                    url: secondaryUrl,
                    tier: "secondary",
                    startedAt: performance.now(),
                };
                attachSocketListeners(secondaryCandidate);
            } else {
                secondaryUnavailable = true;
            }

            if (
                fallbackUrl &&
                fallbackUrl !== primaryUrl &&
                fallbackUrl !== secondaryUrl
            ) {
                const socket = io(fallbackUrl, {
                    clusterServers: configuredServers,
                    reconnection: false,
                    timeout: SERVER_FAILOVER_TIMEOUT_MS,
                });
                fallbackCandidate = {
                    socket,
                    ready: false,
                    url: fallbackUrl,
                    tier: "fallback",
                    startedAt: performance.now(),
                };
                attachSocketListeners(fallbackCandidate);
            }

            if (secondaryCandidate) {
                secondaryTimer = setTimeout(
                    markSecondaryUnavailable,
                    SERVER_FAILOVER_TIMEOUT_MS,
                );
            } else {
                maybeSelectFallback();
            }
        };

        attachSocketListeners(primaryCandidate);
        if (!distributed)
            primaryTimer = setTimeout(
                startFailover,
                SERVER_FAILOVER_TIMEOUT_MS,
            );

        return () => {
            captureQuit();
            finishUnansweredRecall("page_left");
            disposed = true;
            if (reconnectTimer) clearTimeout(reconnectTimer);
            clearPrimaryTimer();
            clearSecondaryTimer();
            if (noticeTimer) clearTimeout(noticeTimer);
            cancelDisconnectNotice();
            blipAudioRef.current?.pause();
            powerupAudioRef.current?.pause();
            if ("closePage" in primaryCandidate.socket)
                primaryCandidate.socket.closePage();
            primaryCandidate.socket.disconnect();
            secondaryCandidate?.socket.disconnect();
            fallbackCandidate?.socket.disconnect();
        };
    }, [
        explode,
        displayName,
        clusterServers,
        finishUnansweredRecall,
        captureQuit,
        gameContext,
    ]);

    const isFirstRoomRender = useRef(true);
    useEffect(() => {
        if (isFirstRoomRender.current) {
            isFirstRoomRender.current = false;
            return;
        }

        if (!soundEffects) return;

        const audio = blipAudioRef.current;
        if (audio) {
            audio.currentTime = 0;
            audio.volume = 1;
            audio
                .play()
                .catch(() =>
                    console.log("Audio playback prevented by browser policy."),
                );
        }
    }, [users?.length, soundEffects]);

    const isFirstBombRender = useRef(true);
    useEffect(() => {
        if (isFirstBombRender.current) {
            isFirstBombRender.current = false;
            return;
        }

        if (!soundEffects) return;

        const audio = powerupAudioRef.current;
        if (audio) {
            audio.currentTime = 0;
            audio.volume = 1;
            audio
                .play()
                .catch(() =>
                    console.log("Audio playback prevented by browser policy."),
                );
        }
    }, [bombStatus, soundEffects]);

    useEffect(() => {
        audioRef.current = new Audio("/MT-RD_17_for_Loop.wav");
        audioRef.current.loop = true;

        const startAudio = () => {
            if (backgroundMusic && audioRef.current) {
                audioRef.current
                    .play()
                    .then(() => {
                        removeListeners();
                    })
                    .catch(() => {});
            }
        };

        const addListeners = () => {
            window.addEventListener("click", startAudio);
            window.addEventListener("touchstart", startAudio);
            window.addEventListener("keydown", startAudio);
        };

        const removeListeners = () => {
            window.removeEventListener("click", startAudio);
            window.removeEventListener("touchstart", startAudio);
            window.removeEventListener("keydown", startAudio);
        };

        startAudio();
        addListeners();

        return () => {
            removeListeners();
            if (audioRef.current) {
                audioRef.current.pause();
            }
        };
    }, [backgroundMusic]);

    const handleJoin = (source: "join_button" | "play_again") => {
        connectionLog("CONNECTION", "Room join requested", { reason: source });
        socketRef.current?.emit("room:join");
    };

    const handleWatch = () => {
        posthog.capture("room_spectating_started", {
            room_id: analyticsRoomId,
            visibility,
        });
        setIsSpectator(true);
    };

    const handleStartGame = () => {
        socketRef.current?.emit("game:start");
    };

    const handlePlayAgain = () => {
        resetExplosion();
        setResult(null);
        setLostDisplayName(null);
        setLoserNames([]);
        setCurrentInput("");
        setHintLengths({});
        setSharedFocusPlayerId(null);
        setIsSpectator(false);
        lastRecommendationRef.current = null;
    };

    const handleLeave = () => {
        captureQuit();
        finishUnansweredRecall("room_left");
        // Clear immediately; the participant snapshot may arrive later.
        lastRecommendationRef.current = null;
        socketRef.current?.emit("room:leave");
    };

    const connection =
        serverError === null
            ? null
            : serverError === UNAVAILABLE_MESSAGE
              ? "failed"
              : "reconnecting";

    const focusedBomb =
        room?.bombs?.find((bomb) => users[bomb.holder]?.id === userId) ??
        room?.bombs?.find(
            (bomb) => users[bomb.holder]?.id === sharedFocusPlayerId,
        ) ??
        room?.bombs?.[0];
    const focusedItem = focusedBomb
        ? focusedBomb.wordIndex === undefined
            ? null
            : (room?.items?.[focusedBomb.wordIndex] ?? null)
        : currentItem;

    const items = useMemo(() => room?.items ?? [], [room?.items]);
    const studyFormat = focusedItem
        ? getOnlineStudyFormat(focusedItem, items, room?.disabledFormats)
        : "typing";
    const gameId = room?.gameId;
    const bombId = focusedBomb?.id;
    const turn = focusedBomb?.turn;
    const distractorConfig = room?.distractorConfig;
    const choiceOptions = useMemo(
        () =>
            studyFormat === "multiple_choice" &&
            focusedItem &&
            bombId !== undefined &&
            turn !== undefined &&
            gameId
                ? onlineChoiceOptions(
                      focusedItem,
                      items,
                      gameId,
                      bombId,
                      turn,
                      distractorConfig,
                  )
                : undefined,
        [
            studyFormat,
            focusedItem,
            items,
            gameId,
            bombId,
            turn,
            distractorConfig,
        ],
    );

    const promptPresentedAt = useRef<number | undefined>(undefined);
    const promptKey =
        room?.gameId &&
        focusedBomb &&
        focusedItem &&
        userId &&
        users[focusedBomb.holder]?.id === userId
            ? recallAttemptKey(room.gameId, focusedBomb)
            : null;
    useLayoutEffect(() => {
        promptPresentedAt.current = promptKey ? Date.now() : undefined;
    }, [promptKey]);

    return (
        <>
            <GameView
                reserveTopSpace={showGameSettings}
                room={room}
                users={users}
                positions={userPositions}
                userId={userId}
                currentTurn={focusedBomb?.holder ?? currentTurn}
                bombStatus={focusedBomb?.status ?? bombStatus ?? 0}
                currentItem={focusedItem}
                itemPresentationKey={
                    focusedBomb ? focusedBomb.id + ":" + focusedBomb.turn : 0
                }
                currentInput={currentInput}
                answerMode={answerModeFromFormat(studyFormat)}
                choiceOptions={choiceOptions}
                onSelectionAnswer={(correct, hadMistake, responseMs) => {
                    if (!correct) return;
                    if (
                        !focusedItem ||
                        !focusedBomb ||
                        !userId ||
                        users[focusedBomb.holder]?.id !== userId
                    )
                        return;
                    const session = onlineMemoryRef.current;
                    if (!session || session.roomId !== room?.id) return;
                    const updated = recordOnlineAnswerModeResult(
                        session,
                        focusedItem.id,
                        "selection",
                        correct,
                        (diagnostic) =>
                            socketRef.current?.emit(
                                "learning:diagnostic",
                                diagnostic,
                            ),
                        hadMistake,
                        responseMs,
                        promptPresentedAt.current,
                    );
                    if (!updated && (session.choiceCount ?? 4) >= 2) return;
                    setOnlineMemoryReady((revision) => revision + 1);
                    if (correct) publishOnlineRecommendation();
                }}
                hintDelaysMs={ONLINE_HINT_DELAYS_MS}
                remoteHintLength={
                    hintLengths[focusedBomb?.id ?? ""] ??
                    focusedBomb?.hintLength ??
                    0
                }
                onHintChange={(length) =>
                    socketRef.current?.emit("hint:update", { length })
                }
                failureCount={failureCount}
                isStarted={isStarted}
                isSpectator={isSpectator}
                connection={connection}
                notice={notice}
                result={result}
                lostDisplayName={lostDisplayName}
                loserNames={loserNames}
                loserIds={room?.losers?.map((loser) => loser.id)}
                bombs={room?.bombs}
                enableRemoteTypingSync={false}
                bombRef={bombRef}
                explosionLayer={explosionLayer}
                onRecallProgress={(progress: RecallProgress) => {
                    const session = onlineMemoryRef.current;
                    if (
                        !session ||
                        session.roomId !== room?.id ||
                        !room?.gameId ||
                        !focusedBomb ||
                        !focusedItem ||
                        users[focusedBomb.holder]?.id !== userId
                    )
                        return;
                    const registration = trackRecallDiagnostic(
                        recallDiagnosticsRef.current,
                        {
                            key: recallAttemptKey(room.gameId, focusedBomb),
                            itemId: focusedItem.id,
                            answerLength:
                                getTypingAnswer(focusedItem)?.length ?? 0,
                            progress,
                        },
                        session,
                    );
                    if (registration)
                        socketRef.current?.emit(
                            "learning:diagnostic",
                            registration,
                        );
                }}
                onRecallComplete={(observation: RecallObservation) => {
                    if (
                        !focusedItem ||
                        !focusedBomb ||
                        !userId ||
                        users[focusedBomb.holder]?.id !== userId ||
                        !observation.success
                    )
                        return;
                    const session = onlineMemoryRef.current;
                    if (!session || session.roomId !== room?.id) return;
                    const attemptKey = completeRecallDiagnostic(
                        recallDiagnosticsRef.current,
                    );
                    const updated = recordOnlineRecall(
                        session,
                        focusedItem.id,
                        observation,
                        (diagnostic) =>
                            socketRef.current?.emit("learning:diagnostic", {
                                ...diagnostic,
                                attemptKey,
                            }),
                        promptPresentedAt.current,
                    );
                    if (!updated) return;
                    setOnlineMemoryReady((revision) => revision + 1);
                    publishOnlineRecommendation();
                }}
                onSuccess={(answer) => {
                    if (
                        !focusedItem ||
                        !userId ||
                        users[focusedBomb?.holder ?? currentTurn]?.id !== userId
                    )
                        return;
                    const submission: WordSubmission | undefined =
                        room?.gameId && focusedBomb
                            ? {
                                  ...answer,
                                  gameId: room.gameId,
                                  bombId: focusedBomb.id,
                                  turn: focusedBomb.turn,
                              }
                            : undefined; // Room snapshots from older servers may not have bombs.
                    if (activeGameRef.current)
                        posthog.capture("item_answered", {
                            ...gameContext,
                            format: gameFormat(
                                answerModeFromFormat(answer.format),
                            ),
                            ...(answer.format === "flashcard"
                                ? { completed: true }
                                : { correct: true }),
                            item_id: focusedItem.id,
                        });
                    if (submission)
                        socketRef.current?.emit("word:success", submission);
                    else socketRef.current?.emit("word:success");
                }}
                onChangeInput={(input, failed, feedback) => {
                    if (
                        failed &&
                        focusedItem &&
                        focusedBomb &&
                        userId &&
                        users[focusedBomb.holder]?.id === userId
                    ) {
                        const session = onlineMemoryRef.current;
                        if (session && session.roomId === room?.id) {
                            const updated = recordOnlineAnswerModeResult(
                                session,
                                focusedItem.id,
                                "input",
                                false,
                            );
                            if (updated) {
                                setOnlineMemoryReady(
                                    (revision) => revision + 1,
                                );
                            }
                        }
                    }
                    const value = input.slice(0, MAX_CURRENT_INPUT_LENGTH);
                    socketRef.current?.emit(
                        "currentInput",
                        failed || feedback === "timed-hint-reset"
                            ? { input: value, failed: true }
                            : value,
                    );
                }}
                onPlayAgain={handlePlayAgain}
                onCreateRoom={() => {
                    startNavigationProgress();
                    router.push(getSignInUrl());
                }}
                onJoin={() => handleJoin("join_button")}
                onWatch={handleWatch}
                onStartGame={handleStartGame}
                onLeave={handleLeave}
                onBack={() => {
                    handleLeave();
                    startNavigationProgress();
                    router.push(backHref);
                }}
            />
            {showGameSettings && (
                <header className="absolute top-0 right-0 flex justify-end p-4 gap-4">
                    <GameSettings
                        backgroundMusic={backgroundMusic}
                        soundEffects={soundEffects}
                        onBackgroundMusicChange={(next) =>
                            void setSetting("background_musics", next)
                        }
                        userSettingsDisabled={!ready || saving}
                        userSettingsError={settingsError}
                        onSoundEffectsChange={(next) =>
                            void setSetting("sound_effects", next)
                        }
                    />
                </header>
            )}
        </>
    );
}
