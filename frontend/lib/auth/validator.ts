import { promptLengthError, answerLengthError } from "../room/item-limits.mjs";
import {
    isValidDisplayName,
    MAX_DISPLAY_NAME_LENGTH,
} from "../../../backend/shared/displayName";
import type { Item } from "@/type";

export const validateEmail = (email?: string) => {
    const MAX_EMAIL_LENGTH = 254;

    if (!email) {
        return "メールアドレスを入力してください。";
    }

    email = email.trim();

    if (email.length > MAX_EMAIL_LENGTH) {
        return "メールアドレスの形式が正しくありません。";
    }

    if (email.indexOf("@") !== email.lastIndexOf("@")) {
        return "メールアドレスの形式が正しくありません。";
    }

    const at = email.indexOf("@");

    if (at <= 0 || at >= email.length - 1) {
        return "メールアドレスの形式が正しくありません。";
    }

    const local = email.slice(0, at);
    const domain = email.slice(at + 1);

    const dot = domain.lastIndexOf(".");

    if (local.length === 0 || dot <= 0 || dot === domain.length - 1) {
        return "メールアドレスの形式が正しくありません。";
    }

    return null;
};

export const validateItems = (items?: Item[]) => {
    const MAX_ARRAY_LENGTH = 512;

    if (!items) {
        return "問題を入力してください。";
    }

    if (items.length > MAX_ARRAY_LENGTH) {
        return "問題は512個以内にしてください。";
    }

    const ids = new Set<string>();

    for (const item of items) {
        if (!item.id || ids.has(item.id)) {
            return "問題IDが不正です。";
        }
        ids.add(item.id);

        if (item.type === "typed_recall") {
            const lengthError =
                promptLengthError(item.prompt) ??
                answerLengthError(item.answer);
            if (lengthError) return lengthError;

            if (!item.answer.trim()) {
                return "回答を入力してください。";
            }
        }
    }

    return null;
};

export const validatePassword = (password?: string) => {
    const MIN_PASSWORD_LENGTH = 8;
    const MAX_PASSWORD_LENGTH = 64;

    if (!password) {
        return "パスワードを入力してください。";
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
        return "パスワードは8文字以上で入力してください。";
    }

    if (password.length > MAX_PASSWORD_LENGTH) {
        return "パスワードは64文字以内で入力してください。";
    }

    return null;
};

export const validateMaxPlayers = (maxPlayers: number) => {
    const MAX_MAX_PLAYERS = 16;
    const MIN_MAX_PLAYERS = 2;

    if (!maxPlayers) {
        return "最大プレイヤー数を入力してください。";
    }

    if (maxPlayers < MIN_MAX_PLAYERS) {
        return "最大プレイヤー数は2人以上にしてください。";
    }

    if (maxPlayers > MAX_MAX_PLAYERS) {
        return "最大プレイヤー数は16人以下にしてください。";
    }

    return null;
};

export const validateExplanation = (explanation?: string) => {
    const MAX_EXPLANATION_LENGTH = 512;

    if (explanation && explanation.length > MAX_EXPLANATION_LENGTH) {
        return "説明は512文字以内で入力してください。";
    }

    return null;
};

export const validateTitle = (title?: string) => {
    const MAX_TITLE_LENGTH = 64;

    if (!title) {
        return "セット名を入力してください。";
    }

    if (title.length > MAX_TITLE_LENGTH) {
        return "セット名は64文字以内で入力してください。";
    }

    return null;
};

// Keep in sync with ei_typebomb_user_profiles_username_check.
export const validateUsername = (username?: string) => {
    if (typeof username !== "string" || !username)
        return "ユーザー名を入力してください。";
    if (username.length < 3 || username.length > 32)
        return "ユーザー名は3〜32文字で入力してください。";
    if (!/^[a-z0-9][a-z0-9_.-]{1,30}[a-z0-9]$/.test(username))
        return "ユーザー名には半角英小文字、数字、ピリオド、アンダースコア、ハイフンのみ使用でき、先頭と末尾は英小文字または数字にしてください。";
    return null;
};

export const validateDisplayName = (displayName?: string) => {
    if (typeof displayName !== "string" || !displayName.trim())
        return "表示名を入力してください。";
    const name = displayName.trim();
    if (name.length > MAX_DISPLAY_NAME_LENGTH)
        return "表示名は50文字以内で入力してください（絵文字など一部の文字は2文字分です）。";
    if (!isValidDisplayName(name))
        return "表示名に使用できない制御文字や書式文字が含まれています。";
    return null;
};

export const MAX_LINK_LENGTH = 64;
export const MIN_LINK_LENGTH = 3;
// Match the PostgreSQL ei_typebomb_rooms_link_check constraint.
export const ROOM_LINK_PATTERN = "^[a-z0-9][a-z0-9_.-]{1,62}[a-z0-9]$";
const roomLinkPattern = new RegExp(ROOM_LINK_PATTERN);

export const validateLink = (link?: string) => {
    if (!link) {
        return "リンクを入力してください。";
    }

    if (link.length < MIN_LINK_LENGTH) {
        return "リンクは3文字以上で入力してください。";
    }

    if (link.length > MAX_LINK_LENGTH) {
        return "リンクは64文字以内で入力してください。";
    }

    if (!roomLinkPattern.test(link)) {
        return "リンクには半角英小文字、数字、ピリオド、アンダースコア、ハイフンのみ使用でき、先頭と末尾は英小文字または数字にしてください。";
    }

    const reservedLinks = new Set([
        "account",
        "sign-up",
        "auth",
        "display-name",
        "favicon.ico",
        "game",
        "game-demo",
        "join",
        "latest",
        "manifest.json",
        "my-rooms",
        "playground",
        "robots.txt",
        "room",
        "selection",
        "server-health",
        "server-url",
        "sign-in",
        "sitemap.xml",
    ]);
    if (reservedLinks.has(link)) {
        return "このリンクは使用できません。別のリンクを入力してください。";
    }

    return null;
};

export const validateGameDuration = (duration: number) => {
    // Keep the randomized timeout within Node.js's signed 32-bit timer limit.
    if (!Number.isInteger(duration) || duration < 1 || duration > 2147473) {
        return "ゲームの時間は1〜2147473秒の整数で入力してください。";
    }
    return null;
};
