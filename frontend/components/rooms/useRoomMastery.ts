"use client";

import { useEffect, useRef, useState } from "react";
import type { RoomMastery } from "@/lib/playground/room-mastery";

const BATCH_SIZE = 24;
type Scope = {
    controller: AbortController;
    requested: Set<string>;
};

/** The caller keys its list content by route and viewer identity. No shared
 * cache, persistence, polling or focus-triggered refresh. */
export function useRoomMastery(userId: string | null, roomIds: readonly string[]) {
    const [mastery, setMastery] = useState<Record<string, RoomMastery>>({});
    const scope = useRef<Scope | null>(null);
    const idsKey = JSON.stringify(roomIds);

    useEffect(() => {
        const active = { controller: new AbortController(), requested: new Set<string>() };
        scope.current = active;
        return () => {
            active.controller.abort();
            if (scope.current === active) scope.current = null;
        };
    }, []);

    useEffect(() => {
        const active = scope.current;
        if (!userId || !active) return;
        const ids = (JSON.parse(idsKey) as string[]).filter(id => !active.requested.has(id));
        for (const id of ids) active.requested.add(id);
        const { signal } = active.controller;
        void (async () => {
            for (let i = 0; i < ids.length; i += BATCH_SIZE) {
                if (signal.aborted) return;
                const batch = ids.slice(i, i + BATCH_SIZE);
                try {
                    const res = await fetch("/api/room-mastery", {
                        method: "POST", credentials: "same-origin", cache: "no-store", signal,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ roomIds: batch }),
                    });
                    if (!res.ok) continue;
                    const payload = await res.json() as { userId: string; mastery: Record<string, RoomMastery> };
                    if (signal.aborted || scope.current !== active || payload.userId !== userId) continue;
                    const entries = Object.fromEntries(batch.flatMap(id =>
                        payload.mastery?.[id] ? [[id, payload.mastery[id]]] : [],
                    ));
                    setMastery(previous => ({ ...previous, ...entries }));
                } catch {
                    // Personal progress is optional: never block the list.
                }
            }
        })();
    }, [idsKey, userId]);

    return userId ? mastery : {};
}
