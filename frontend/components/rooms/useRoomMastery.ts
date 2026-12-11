"use client";

import { useEffect, useRef, useState } from "react";
import { summarizeRoomMastery, type RoomMastery } from "@/lib/playground/mastery-summary";
import { loadGuestMemory } from "@/lib/playground/guest-memory";

const BATCH_SIZE = 24;
type Scope = {
    controller: AbortController;
    requested: Set<string>;
};

/** Scope personal data to the current viewer and route without remounting
 * cards or resetting list pagination. No shared cache, persistence or polling. */
export function useRoomMastery(userId: string | null, pathname: string | null, roomIds: readonly string[], viewerReady: boolean, authEpoch: number) {
    const scopeKey = JSON.stringify([pathname, userId, viewerReady, authEpoch]);
    const [state, setState] = useState<{ key: string; mastery: Record<string, RoomMastery> }>(
        () => ({ key: scopeKey, mastery: {} }),
    );
    // Reset before rendering on identity changes; an effect-only reset would
    // leave the previous account's bars visible for one commit.
    if (state.key !== scopeKey) setState({ key: scopeKey, mastery: {} });
    const scope = useRef<Scope | null>(null);
    const idsKey = JSON.stringify(roomIds);

    useEffect(() => {
        const active = { controller: new AbortController(), requested: new Set<string>() };
        scope.current = active;
        return () => {
            active.controller.abort();
            if (scope.current === active) scope.current = null;
        };
    }, [scopeKey]);

    useEffect(() => {
        const active = scope.current;
        if (!viewerReady || !active) return;
        const ids = [...new Set(JSON.parse(idsKey) as string[])].filter(id => !active.requested.has(id));
        for (const id of ids) active.requested.add(id);
        const { signal } = active.controller;
        void (async () => {
            for (let i = 0; i < ids.length; i += BATCH_SIZE) {
                if (signal.aborted) return;
                const batch = ids.slice(i, i + BATCH_SIZE);
                try {
                    // Read only the guest namespace. Never inspect account queues.
                    const local = userId ? null : new Map(batch.map(id => [id, loadGuestMemory(id)]));
                    // Fetch the same public metadata regardless of local history.
                    // Otherwise request presence itself reveals guest learning activity.
                    const res = await fetch("/api/room-mastery", {
                        method: "POST", credentials: userId ? "same-origin" : "omit", cache: "no-store", signal,
                        headers: { "Content-Type": "application/json" },
                        // Request all visible IDs in this batch, not a list of learned items.
                        body: JSON.stringify(userId ? { roomIds: batch } : { roomIds: batch, publicItemsOnly: true }),
                    });
                    if (!res.ok) continue;
                    const payload = await res.json() as {
                        userId?: string; mastery?: Record<string, RoomMastery>;
                        itemIdsByRoom?: Record<string, string[]>;
                    };
                    if (signal.aborted || scope.current !== active) continue;
                    let entries: Record<string, RoomMastery>;
                    if (local) {
                        const now = Date.now();
                        entries = Object.fromEntries(batch.flatMap(id => {
                            const ids = payload.itemIdsByRoom?.[id];
                            if (!Array.isArray(ids) || !ids.every(item => typeof item === "string")) return [];
                            const summary = summarizeRoomMastery(ids, local.get(id) ?? {}, now);
                            return summary ? [[id, summary]] : [];
                        }));
                    } else {
                        if (payload.userId !== userId) continue;
                        entries = Object.fromEntries(batch.flatMap(id =>
                            payload.mastery?.[id] ? [[id, payload.mastery[id]]] : [],
                        ));
                    }
                    setState(previous => previous.key === scopeKey
                        ? { key: scopeKey, mastery: { ...previous.mastery, ...entries } }
                        : previous);
                } catch {
                    // Personal progress is optional: never block the list.
                }
            }
        })();
    }, [idsKey, userId, viewerReady, scopeKey]);

    return viewerReady && state.key === scopeKey ? state.mastery : {};
}
