"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { summarizeRoomMastery, type RoomMastery } from "@/lib/playground/mastery-summary";
import { loadGuestMemory } from "@/lib/playground/guest-memory";

const BATCH_SIZE = 24;
type Mastery = Record<string, RoomMastery>;
const EMPTY: Mastery = {};

function createRequests(userId: string | null) {
    const listeners = new Set<() => void>();
    const requested = new Set<string>();
    const pending = new Set<string>();
    let snapshot: Mastery = EMPTY;
    let active: AbortController | null = null;

    async function drain(controller: AbortController) {
        const { signal } = controller;
        try {
            while (!signal.aborted && pending.size) {
                const batch = [...pending].slice(0, BATCH_SIZE);
                for (const id of batch) pending.delete(id);
                try {
                    // Send the same visible IDs for every guest, regardless of local history.
                    const res = await fetch("/api/room-mastery", {
                        method: "POST", credentials: userId ? "same-origin" : "omit", cache: "no-store", signal,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(userId ? { roomIds: batch } : { roomIds: batch, publicItemsOnly: true }),
                    });
                    if (!res.ok) continue;
                    const payload = await res.json() as {
                        userId?: string; mastery?: Mastery; itemIdsByRoom?: Record<string, string[]>;
                    };
                    if (signal.aborted || (userId && payload.userId !== userId)) continue;

                    const entries: Mastery = {};
                    const now = Date.now();
                    for (const id of batch) {
                        if (userId) {
                            if (payload.mastery?.[id]) entries[id] = payload.mastery[id];
                        } else {
                            const ids = payload.itemIdsByRoom?.[id];
                            if (!Array.isArray(ids) || !ids.every(item => typeof item === "string")) continue;
                            const summary = summarizeRoomMastery(ids, loadGuestMemory(id), now);
                            if (summary) entries[id] = summary;
                        }
                    }
                    if (Object.keys(entries).length) {
                        snapshot = { ...snapshot, ...entries };
                        for (const listener of listeners) listener();
                    }
                } catch {
                    // Mastery is optional. Continue with the next batch.
                }
            }
        } finally {
            if (active === controller) active = null;
        }
    }

    return {
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
                // Preserve requests through a same-commit mount or Strict Mode replay.
                queueMicrotask(() => {
                    if (listeners.size) return;
                    active?.abort();
                    active = null;
                    requested.clear();
                    pending.clear();
                    snapshot = EMPTY;
                });
            };
        },
        getSnapshot: () => snapshot,
        request(ids: string[]) {
            for (const id of ids) {
                if (requested.has(id)) continue;
                requested.add(id);
                pending.add(id);
            }
            if (active || !pending.size) return;
            const controller = new AbortController();
            active = controller;
            // Effects from sibling consumers contribute to the same batch.
            queueMicrotask(() => void drain(controller));
        },
    };
}

const Context = createContext<ReturnType<typeof createRequests> | null>(null);
const emptySnapshot = () => EMPTY;
const noopSubscribe = () => () => {};

export function RoomMasteryProvider({ children, userId, viewerReady, authEpoch }: {
    children: ReactNode;
    userId: string | null;
    viewerReady: boolean;
    authEpoch: number;
}) {
    const pathname = usePathname();
    // Replace the store during render so account changes hide previous bars
    // immediately, and navigating back after study always fetches fresh progress.
    const scope = JSON.stringify([pathname, userId, viewerReady, authEpoch]);
    const requests = useMemo(() => {
        const [, viewer, ready] = JSON.parse(scope) as [string | null, string | null, boolean, number];
        return ready ? createRequests(viewer) : null;
    }, [scope]);
    return <Context.Provider value={requests}>{children}</Context.Provider>;
}

export function useRoomMastery(roomIds: readonly string[]) {
    const requests = useContext(Context);
    const idsKey = JSON.stringify(roomIds);
    const mastery = useSyncExternalStore(
        requests?.subscribe ?? noopSubscribe,
        requests?.getSnapshot ?? emptySnapshot,
        emptySnapshot,
    );
    useEffect(() => {
        requests?.request(JSON.parse(idsKey) as string[]);
    }, [idsKey, requests]);
    return mastery;
}
