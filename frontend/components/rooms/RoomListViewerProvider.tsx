"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { RoomMasteryProvider } from "./RoomMasteryProvider";
import { toggleSavedRoom } from "@/lib/room/save";
import {
    VIEWER_AUTH_CHANGE_KEY,
    viewerAuthCookies,
} from "@/lib/auth/viewer-change";

/**
 * Only viewer-specific data lives here; public room summaries remain in the
 * Vercel ISR page. The site frame keeps this provider mounted across
 * feeds and room details so the navigation retains its viewer state.
 */
export type FeedCurrentUser = {
    id: string;
    email: string | null;
    displayName: string | null;
    username?: string;
};

export type FeedViewerSnapshot = {
    status: "idle" | "ready" | "error";
    currentUser: FeedCurrentUser | null;
    ownedRoomIds: string[];
    savedRoomIds: string[];
};

const GUEST: FeedViewerSnapshot = {
    status: "ready",
    currentUser: null,
    ownedRoomIds: [],
    savedRoomIds: [],
};

const INITIAL: FeedViewerSnapshot = { ...GUEST, status: "idle" };

type FeedViewerContext = {
    enterBrowse: () => () => void;
    reconcile: (
        viewer: Omit<FeedViewerSnapshot, "status" | "savedRoomIds"> & {
            savedRoomIds: string[] | null;
        },
    ) => void;
    snapshot: FeedViewerSnapshot;
    authEpoch: number;
    ensureLoaded: () => void;
    retry: () => void;
    resetToGuest: () => FeedViewerSnapshot;
    finishSignOut: () => void;
    restore: (snapshot: FeedViewerSnapshot) => void;
    toggleSaved: (
        userId: string,
        roomId: string,
    ) => Promise<Awaited<ReturnType<typeof toggleSavedRoom>> | null>;
};

const Context = createContext<FeedViewerContext | null>(null);

const isViewerPayload = (
    value: unknown,
): value is Omit<FeedViewerSnapshot, "status"> => {
    if (!value || typeof value !== "object") return false;
    const data = value as Partial<FeedViewerSnapshot>;
    if (
        !Array.isArray(data.ownedRoomIds) ||
        !Array.isArray(data.savedRoomIds) ||
        !data.ownedRoomIds.every((id) => typeof id === "string") ||
        !data.savedRoomIds.every((id) => typeof id === "string")
    ) {
        return false;
    }
    if (data.currentUser === null) {
        return data.ownedRoomIds.length === 0 && data.savedRoomIds.length === 0;
    }
    return (
        !!data.currentUser &&
        typeof data.currentUser.id === "string" &&
        data.currentUser.id.length > 0
    );
};

export function RoomListViewerProvider({ children }: { children: ReactNode }) {
    const [snapshot, setSnapshot] = useState<FeedViewerSnapshot>(INITIAL);
    const [authEpoch, setAuthEpoch] = useState(0);
    const externalAuthChanged = useRef(false);
    const deferredAuthChange = useRef(false);
    const snapshotRef = useRef<FeedViewerSnapshot>(INITIAL);
    const requestRef = useRef<AbortController | null>(null);
    const generationRef = useRef(0);
    const signOutRef = useRef<"pending" | "complete" | null>(null);
    const pendingSaves = useRef(new Map<string, { saved: boolean }>());
    const activeBrowsers = useRef(0);

    const commit = useCallback((next: FeedViewerSnapshot) => {
        if (snapshotRef.current.currentUser?.id !== next.currentUser?.id)
            pendingSaves.current.clear();
        snapshotRef.current = next;

        if (pendingSaves.current.size === 0) {
            setSnapshot(next);
            return;
        }

        const savedRoomIds = new Set(next.savedRoomIds);
        for (const [roomId, { saved }] of pendingSaves.current) {
            if (saved) savedRoomIds.add(roomId);
            else savedRoomIds.delete(roomId);
        }
        setSnapshot({ ...next, savedRoomIds: [...savedRoomIds] });
    }, []);

    const cancelViewerRequest = useCallback(() => {
        ++generationRef.current;
        requestRef.current?.abort();
        requestRef.current = null;
    }, []);

    const enterBrowse = useCallback(() => {
        activeBrowsers.current++;
        return () => {
            activeBrowsers.current--;
            // Route siblings may replace each other in one commit. Keep their
            // shared viewer, and reload it when returning from outside browse.
            queueMicrotask(() => {
                if (activeBrowsers.current || signOutRef.current === "pending")
                    return;
                cancelViewerRequest();
                commit(INITIAL);
            });
        };
    }, [cancelViewerRequest, commit]);

    const fetchViewer = useCallback(
        (verifyAfterSignOut = false) => {
            if (
                requestRef.current ||
                (!verifyAfterSignOut && snapshotRef.current.status !== "idle")
            )
                return;

            const controller = new AbortController();
            const generation = ++generationRef.current;
            requestRef.current = controller;

            // Leave status as "idle" until the response arrives. Public-page
            // rendering is not delayed, and this avoids setState in mount effects.
            void (async () => {
                try {
                    const response = await fetch("/api/room-list-viewer", {
                        credentials: "same-origin",
                        cache: "no-store",
                        signal: controller.signal,
                    });
                    if (!response.ok) throw new Error("Viewer lookup failed");
                    const payload: unknown = await response.json();
                    if (!isViewerPayload(payload))
                        throw new Error("Invalid viewer payload");
                    if (
                        controller.signal.aborted ||
                        generation !== generationRef.current
                    )
                        return;

                    commit({
                        status: "ready",
                        currentUser: payload.currentUser,
                        ownedRoomIds: payload.ownedRoomIds,
                        savedRoomIds: payload.savedRoomIds,
                    });
                } catch (error) {
                    if (
                        controller.signal.aborted ||
                        generation !== generationRef.current
                    )
                        return;
                    reportClientIncident("room.viewer_request", error);
                    // Preserve an already verified/ready viewer during a recheck,
                    // but never strand an invalidated viewer in an idle state.
                    if (
                        !verifyAfterSignOut ||
                        snapshotRef.current.status !== "ready"
                    )
                        commit({ ...GUEST, status: "error" });
                } finally {
                    if (requestRef.current === controller)
                        requestRef.current = null;
                }
            })();
        },
        [commit],
    );

    const invalidateViewer = useCallback(() => {
        // Do not lose a cross-tab change while a local sign-out is pending.
        externalAuthChanged.current = true;
        if (signOutRef.current === "pending") {
            deferredAuthChange.current = true;
            return;
        }
        deferredAuthChange.current = false;
        // Invalidate even if the verified replacement is the same account.
        // A new generation also fences any old in-flight mastery response.
        const shouldReload =
            snapshotRef.current.status !== "idle" ||
            Boolean(requestRef.current) ||
            activeBrowsers.current > 0;
        cancelViewerRequest();
        setAuthEpoch((epoch) => epoch + 1);
        commit(INITIAL);
        if (shouldReload) fetchViewer();
    }, [cancelViewerRequest, commit, fetchViewer]);

    useEffect(() => {
        let cookieSnapshot = viewerAuthCookies(document.cookie);
        const checkCookies = () => {
            const next = viewerAuthCookies(document.cookie);
            if (next === cookieSnapshot) return;
            cookieSnapshot = next;
            invalidateViewer();
        };
        const onStorage = (event: StorageEvent) => {
            if (event.key !== VIEWER_AUTH_CHANGE_KEY) return;
            cookieSnapshot = viewerAuthCookies(document.cookie);
            invalidateViewer();
        };
        const onVisible = () => {
            if (document.visibilityState === "visible") checkCookies();
        };
        // Server actions update cookies, not necessarily Supabase's client
        // broadcast channel. Cookie Store plus an opaque cross-tab signal cover
        // those writes; focus/visibility handles browsers without Cookie Store.
        const cookieStore = (window as Window & { cookieStore?: EventTarget })
            .cookieStore;
        cookieStore?.addEventListener("change", checkCookies);
        window.addEventListener("storage", onStorage);
        window.addEventListener("focus", checkCookies);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            cookieStore?.removeEventListener("change", checkCookies);
            window.removeEventListener("storage", onStorage);
            window.removeEventListener("focus", checkCookies);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [invalidateViewer]);

    const resetToGuest = useCallback(() => {
        const previous = snapshotRef.current;
        signOutRef.current = "pending";
        cancelViewerRequest();
        // Disable initial personalized prop fallbacks even if browsing is
        // re-entered before a cookie notification is delivered.
        setAuthEpoch((epoch) => epoch + 1);
        commit(GUEST);
        return previous;
    }, [cancelViewerRequest, commit]);

    const finishSignOut = useCallback(() => {
        if (signOutRef.current !== "pending") return;
        signOutRef.current = "complete";
        if (deferredAuthChange.current) invalidateViewer();
    }, [invalidateViewer]);

    const restore = useCallback(
        (previous: FeedViewerSnapshot) => {
            signOutRef.current = null;
            if (deferredAuthChange.current) {
                // The old snapshot is no longer authoritative. Verify the current
                // cookie-backed session instead of briefly restoring private data.
                invalidateViewer();
                return;
            }
            cancelViewerRequest();
            commit(previous);
        },
        [cancelViewerRequest, commit, invalidateViewer],
    );

    const reconcile = useCallback(
        (viewer: Parameters<FeedViewerContext["reconcile"]>[0]) => {
            if (signOutRef.current === "pending") return;
            const previous = snapshotRef.current;
            const sameUser =
                viewer.currentUser?.id === previous.currentUser?.id;
            if (
                (externalAuthChanged.current &&
                    (previous.status !== "ready" || !sameUser)) ||
                (signOutRef.current === "complete" &&
                    viewer.currentUser &&
                    !sameUser)
            ) {
                // Cached personalized pages can carry an older identity after
                // sign-out. Only a fresh private lookup can restore that identity.
                fetchViewer(true);
                return;
            }
            cancelViewerRequest();
            commit({
                ...viewer,
                status: "ready",
                savedRoomIds:
                    viewer.savedRoomIds ??
                    (sameUser ? previous.savedRoomIds : []),
            });
        },
        [cancelViewerRequest, commit, fetchViewer],
    );

    const retry = useCallback(() => {
        cancelViewerRequest();
        commit(INITIAL);
        fetchViewer();
    }, [cancelViewerRequest, commit, fetchViewer]);

    const toggleSaved = useCallback(
        async (userId: string, roomId: string) => {
            const viewer = snapshotRef.current;
            if (
                viewer.currentUser?.id !== userId ||
                pendingSaves.current.has(roomId)
            )
                return null;

            const pending = { saved: !viewer.savedRoomIds.includes(roomId) };
            pendingSaves.current.set(roomId, pending);
            commit(viewer);

            let result: Awaited<ReturnType<typeof toggleSavedRoom>> | undefined;
            try {
                result = await toggleSavedRoom(roomId);
                return pendingSaves.current.get(roomId) === pending
                    ? result
                    : null;
            } finally {
                // Reconciliation can replace the account while the action runs.
                if (pendingSaves.current.get(roomId) === pending) {
                    pendingSaves.current.delete(roomId);
                    const current = snapshotRef.current;
                    if (result && !result.error) {
                        const savedRoomIds = new Set(current.savedRoomIds);
                        if (result.saved) savedRoomIds.add(roomId);
                        else savedRoomIds.delete(roomId);
                        commit({ ...current, savedRoomIds: [...savedRoomIds] });
                    } else {
                        commit(current);
                    }
                }
            }
        },
        [commit],
    );

    const contextValue = useMemo(
        () => ({
            enterBrowse,
            snapshot,
            authEpoch,
            reconcile,
            ensureLoaded: fetchViewer,
            retry,
            resetToGuest,
            finishSignOut,
            restore,
            toggleSaved,
        }),
        [
            enterBrowse,
            snapshot,
            authEpoch,
            reconcile,
            fetchViewer,
            retry,
            resetToGuest,
            finishSignOut,
            restore,
            toggleSaved,
        ],
    );

    return (
        <Context.Provider value={contextValue}>
            <RoomMasteryProvider
                userId={snapshot.currentUser?.id ?? null}
                viewerReady={snapshot.status === "ready"}
                authEpoch={authEpoch}
            >
                {children}
            </RoomMasteryProvider>
        </Context.Provider>
    );
}

export function useRoomListViewer(): FeedViewerContext {
    const context = useContext(Context);
    if (!context)
        throw new Error("RoomList must be inside RoomListViewerProvider");
    return context;
}
