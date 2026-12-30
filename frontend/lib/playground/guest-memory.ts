import { reportClientIncident } from "../analytics/client-incidents";
import { isValidAnswerModeStats, type ItemMemoryState } from "./memory";

export const GUEST_MEMORY_USER_ID = "playground-guest";
const guestMemoryKey = (roomId: string) => `playground-memory:guest:${roomId}`;

export const loadGuestMemory = (
    roomId: string,
    itemIds?: ReadonlySet<string>,
    storage?: Pick<Storage, "getItem">,
): Record<string, ItemMemoryState> => {
    try {
        const parsed: unknown = JSON.parse(
            (storage ?? localStorage).getItem(guestMemoryKey(roomId)) ?? "{}",
        );
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return {};
        return Object.fromEntries(
            Object.entries(parsed).filter(([id, value]) => {
                if (
                    (itemIds && !itemIds.has(id)) ||
                    !value ||
                    typeof value !== "object"
                )
                    return false;
                const m = value as Partial<ItemMemoryState>;
                return (
                    m.itemId === id &&
                    m.roomId === roomId &&
                    m.userId === GUEST_MEMORY_USER_ID &&
                    Number.isFinite(m.stability) &&
                    Number.isFinite(m.difficulty) &&
                    Number.isFinite(m.reviewCount) &&
                    (m.lastReviewedAt == null ||
                        !Number.isNaN(Date.parse(m.lastReviewedAt))) &&
                    (m.lastPresentedAt == null ||
                        !Number.isNaN(Date.parse(m.lastPresentedAt))) &&
                    (m.updatedAt == null ||
                        !Number.isNaN(Date.parse(m.updatedAt))) &&
                    (m.answerModeStats == null ||
                        isValidAnswerModeStats(m.answerModeStats))
                );
            }),
        ) as Record<string, ItemMemoryState>;
    } catch (error) {
        reportClientIncident("learning.storage_read", error, true, {
            outcome: "degraded",
            fallback: "empty_memory",
        });
        return {};
    }
};

export const mergeGuestMemory = (
    current: Record<string, ItemMemoryState>,
    incoming: Record<string, ItemMemoryState>,
): Record<string, ItemMemoryState> => {
    const merged = { ...current };
    for (const [id, memory] of Object.entries(incoming)) {
        const previous = merged[id];
        if (
            !previous ||
            (Date.parse(memory.updatedAt ?? "") || 0) >=
                (Date.parse(previous.updatedAt ?? "") || 0)
        ) {
            merged[id] = memory;
        }
    }
    return merged;
};

export const saveGuestMemory = (
    roomId: string,
    memory: Record<string, ItemMemoryState>,
): Record<string, ItemMemoryState> => {
    const merged = mergeGuestMemory(
        loadGuestMemory(
            roomId,
            new Set([
                ...Object.keys(memory),
                ...Object.keys(readGuestMemoryKeys(roomId)),
            ]),
        ),
        memory,
    );
    try {
        localStorage.setItem(guestMemoryKey(roomId), JSON.stringify(merged));
    } catch (error) {
        reportClientIncident("learning.storage_write", error, true, {
            outcome: "degraded",
            fallback: "volatile_memory",
        });
    }
    return merged;
};

const readGuestMemoryKeys = (roomId: string): Record<string, unknown> => {
    try {
        const value: unknown = JSON.parse(
            localStorage.getItem(guestMemoryKey(roomId)) ?? "{}",
        );
        return value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {};
    } catch (error) {
        reportClientIncident("learning.storage_read", error, true, {
            outcome: "degraded",
            fallback: "empty_memory",
        });
        return {};
    }
};
