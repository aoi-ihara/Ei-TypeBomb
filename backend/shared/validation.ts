import { MAX_SUBMITTED_TYPING_LENGTH, type WordSubmission } from "./study-formats";
import type { ClientGameEvent, ClientPayloads } from "./protocol";
import type { Room } from "./types";
export class ClientError extends Error {}
export const MAX_DISPLAY_NAME_LENGTH = 50;
// Selection questions may transmit longer input than the former 32-character limit.
export const MAX_CURRENT_INPUT_LENGTH = 4096;
const DEFAULT_DISPLAY_NAME = "プレイヤー";
export function validateDisplayName(value: unknown): string {
    if (value === undefined || value === null || value === "")
        return DEFAULT_DISPLAY_NAME;
    if (
        typeof value !== "string" ||
        value.length > MAX_DISPLAY_NAME_LENGTH ||
        /[\p{Cc}\p{Cf}]/u.test(value)
    ) {
        throw new ClientError("表示名が不正です。");
    }
    return value;
}
export function isRequestId(value: unknown): value is string {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            value,
        )
    );
}
export function requireRoomItems(room: Pick<Room, "items">): void {
    if (
        !Array.isArray(room.items) ||
        !room.items.length ||
        room.items.some(
            (item) =>
                !item ||
                typeof item.id !== "string" ||
                item.type !== "typed_recall" ||
                typeof item.prompt !== "string" ||
                typeof item.answer !== "string",
        )
    ) {
        throw new ClientError(
            "ルームに問題が設定されていません。問題を設定してから再度お試しください。",
        );
    }
}
export function parseWordSubmission(data: unknown): WordSubmission | null {
    if (!data || typeof data !== "object") return null;
    const word = data as Record<string, unknown>;
    const { gameId, bombId, turn, format, value, option } = word;
    if (
        typeof gameId !== "string" ||
        gameId.length > 100 ||
        typeof bombId !== "string" ||
        bombId.length > 32 ||
        typeof turn !== "number" ||
        !Number.isSafeInteger(turn) ||
        turn < 0
    )
        return null;
    const target = { gameId, bombId, turn };
    if (format === "flashcard") return { ...target, format };
    if (
        format === "typing" &&
        typeof value === "string" &&
        value.length <= MAX_SUBMITTED_TYPING_LENGTH
    )
        return { ...target, format, value };
    if (
        format === "multiple_choice" &&
        typeof option === "number" &&
        Number.isInteger(option) &&
        option >= 0 &&
        option < 4
    )
        return { ...target, format, option };
    return null;
}

// No-payload actions intentionally ignore extra data, as the existing clients do.
export function parseClientEvent(
    event: unknown,
    data: unknown,
): ClientGameEvent | null {
    switch (event) {
        case "room:join":
        case "room:leave":
        case "game:start":
        case "ping":
            return { event, data: undefined };
        case "word:success": {
            if (data === undefined) return { event, data };
            const submission = parseWordSubmission(data);
            return submission ? { event, data: submission } : null;
        }
        case "hint:update":
            return data &&
                typeof data === "object" &&
                "length" in data &&
                typeof data.length === "number" &&
                Number.isInteger(data.length) &&
                data.length >= 0 &&
                data.length <= MAX_CURRENT_INPUT_LENGTH
                ? { event, data: { length: data.length } }
                : null;
        case "item:recommend":
            return data &&
                typeof data === "object" &&
                "itemId" in data &&
                typeof data.itemId === "string"
                ? { event, data: { itemId: data.itemId } }
                : null;
        case "currentInput":
            return typeof data === "string" ? { event, data } : null;
        case "health:ping":
        case "health:database":
            return isRequestId(data) ? { event, data } : null;
        case "auth:response":
            if (
                !data ||
                typeof data !== "object" ||
                !("jwtToken" in data) ||
                typeof data.jwtToken !== "string"
            ) {
                throw new ClientError(
                    "認証情報が不正です。ルームに入り直してください。",
                );
            }
            if (
                "sessionToken" in data &&
                (typeof data.sessionToken !== "string" ||
                    !data.sessionToken.length ||
                    data.sessionToken.length > 4096)
            ) {
                throw new ClientError("セッション情報が不正です。");
            }
            if (
                "expectedInstance" in data &&
                (typeof data.expectedInstance !== "string" ||
                    data.expectedInstance.length > 100)
            )
                throw new ClientError("ルーム識別子が不正です。");
            return {
                event,
                data: {
                    ...("expectedInstance" in data
                        ? { expectedInstance: data.expectedInstance as string }
                        : {}),
                    jwtToken: data.jwtToken,
                    displayName: validateDisplayName(
                        "displayName" in data ? data.displayName : undefined,
                    ),
                    ...("sessionToken" in data
                        ? { sessionToken: data.sessionToken as string }
                        : {}),
                },
            };
        default:
            return null;
    }
}
export function validateAuthPayload(
    data: unknown,
): ClientPayloads["auth:response"] {
    const parsed = parseClientEvent("auth:response", data);
    if (!parsed || parsed.event !== "auth:response")
        throw new ClientError("認証情報が不正です。");
    return parsed.data;
}
