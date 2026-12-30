"use server";

import { serverError } from "@/lib/server-console";
import { createAdminClient } from "../db/server";
import type { Room } from "@/type";
import isUUID from "validator/es/lib/isUUID";
import { validatePassword } from "../auth/validator";
import { verifyTurnstile } from "../auth/turnstile";
import { getUser, getVerifiedSessionIdForUser } from "../auth/session";
import { recordRoomPlay, type RoomPlayMode } from "./analytics";
import argon2 from "argon2";
import {
    importJWK,
    importPKCS8,
    jwtVerify,
    SignJWT,
    type JWTPayload,
} from "jose";
import { cookies } from "next/headers";
import { createPrivateKey, randomUUID } from "node:crypto";
import { readRoomAccess, readRoomAccessResult } from "./room-access";
import {
    assertMatchingJwtKeys,
    parseEtbJwk,
    readPublicJwtConfig,
    JwtConfigError,
} from "../../../backend/shared/jwtKeys";
import {
    AuthDiagnosticError,
    jwtDiagnostic,
    isOperationalAuthDiagnostic,
    jwtConfigDiagnostic,
    reportAuthDiagnostic,
    type AuthPhase,
    type AuthCode,
} from "../../../backend/shared/authDiagnostics";

async function readRoomToken(diagnose = false) {
    const token = (await cookies()).get("jwt_token")?.value;
    if (!token) {
        if (diagnose)
            reportAuthDiagnostic(
                new AuthDiagnosticError("room_token", "JWT_MISSING"),
                "web",
                "credentials",
            );
        return null;
    }

    try {
        const { publicKey, kid } = await getRoomVerificationKey();
        const { payload, protectedHeader } = await jwtVerify(token, publicKey, {
            algorithms: ["ES256"],
            issuer: "ei-typebomb",
            audience: "authenticated",
            requiredClaims: ["exp", "iat"],
        });
        if (protectedHeader.kid !== kid)
            throw new AuthDiagnosticError("room_token", "JWT_UNKNOWN_KID");
        if (
            payload.role !== "authenticated" ||
            typeof payload.id !== "string" ||
            !isUUID(payload.id, 4)
        )
            throw new AuthDiagnosticError("room_token", "JWT_INVALID_CLAIMS");
        return { token, payload, roomId: payload.id };
    } catch (error) {
        const failure = jwtDiagnostic(error, "room_token");
        if (isOperationalAuthDiagnostic(failure))
            serverError(
                "Room verification failed",
                { code: failure.diagnosticCode },
                "AUTH",
                "room.verify_token",
            );
        if (diagnose) reportAuthDiagnostic(failure, "web", "credentials");
        return null;
    }
}

async function getRoomVerificationKey() {
    try {
        const { jwk, kid } = readPublicJwtConfig(
            process.env.ETB_GAME_JWT_PUBLIC,
            process.env.JWT_KEY_ID,
        );
        return { publicKey: await importJWK(jwk, "ES256"), kid };
    } catch (error) {
        throw jwtConfigDiagnostic(error, "room_token");
    }
}

async function roomTokenIsCurrent(
    payload: JWTPayload,
    access: NonNullable<Awaited<ReturnType<typeof readRoomAccess>>>,
    viewerId?: string | null,
) {
    if (access.visibility !== "private") return true;
    if (
        access.auth_version === null ||
        payload.room_auth_version !== access.auth_version
    )
        return false;
    if (payload.room_access === "password") return access.has_password;
    const userId = viewerId === undefined ? await getUser() : viewerId;
    if (
        !userId ||
        access.user_id !== userId ||
        payload.room_owner_id !== userId
    )
        return false;
    const sessionId = await getVerifiedSessionIdForUser(userId);
    return sessionId !== null && payload.room_owner_session_id === sessionId;
}

async function getAuthorizedRoomToken(roomId?: string, diagnose = false) {
    const auth = await readRoomToken(diagnose);
    if (!auth || (roomId !== undefined && auth.roomId !== roomId)) return null;
    const { access, failure } = await readRoomAccessResult(auth.roomId);
    const authorized =
        access && (await roomTokenIsCurrent(auth.payload, access));
    if (!authorized && diagnose)
        reportAuthDiagnostic(
            failure ??
                new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED"),
            "web",
            "credentials",
        );
    return authorized ? auth : null;
}

export const getAuthToken = async () =>
    (await getAuthorizedRoomToken(undefined, true))?.token;

export const isRoomAuthorized = async (roomId: string) =>
    Boolean(await getAuthorizedRoomToken(roomId));

export const isPrivateRoomRevisionAuthorized = async (
    roomId: string,
    editVersion: number,
) => {
    const auth = await readRoomToken();
    if (auth?.roomId !== roomId) return false;
    const access = await readRoomAccess(roomId);
    return (
        access?.visibility === "private" &&
        access.edit_version === editVersion &&
        (await roomTokenIsCurrent(auth.payload, access))
    );
};

export const prepareRoomJoin = async (link: string) => {
    if (!link) return null;

    const supabase = await createAdminClient();
    const { data, error } = await supabase
        .from("rooms")
        .select("id")
        .eq("link", link)
        .maybeSingle();

    if (error) {
        serverError(
            "Room authorization lookup failed",
            error,
            "DB",
            "room.authorize_lookup",
        );
        return {
            error: "セット情報を取得できませんでした。しばらくしてから再度お試しください。",
        };
    }
    if (!data) return null;

    const access = await readRoomAccess(data.id);
    if (!access) return null;
    if (access.visibility !== "private") {
        await setAuthCookie(data.id);
        return { id: data.id, requiresPassword: false };
    }
    const userId = await getUser();
    if (userId && access.user_id === userId && access.auth_version !== null) {
        if (!(await setOwnerAuthCookie(data.id, access.auth_version, userId)))
            return null;
        return { id: data.id, requiresPassword: false };
    }
    return access.has_password ? { id: data.id, requiresPassword: true } : null;
};

const recordAuthorizedRoomPlay = async (
    roomId: string,
    playMode?: RoomPlayMode,
) => {
    if (!playMode) return;
    try {
        await recordRoomPlay(roomId, playMode);
    } catch (error) {
        // Analytics errors must not block a successful game join.
        console.error("Failed to record authorized room play:", error);
    }
};

export const signInToRoom = async (
    room: Room,
    turnstileToken?: string,
    playMode?: RoomPlayMode,
) => {
    if (!isUUID(room.id, 4)) return "セットIDが正しくありません。";

    const access = await readRoomAccess(room.id);
    if (!access) return "セットが見つかりません。";

    if (access.visibility !== "private") {
        await setAuthCookie(room.id);
    } else {
        const userId = await getUser();
        const authVersion = access.auth_version;
        if (authVersion === null)
            return "セットの認証情報を取得できませんでした。";

        if (userId && access.user_id === userId) {
            if (!(await setOwnerAuthCookie(room.id, authVersion, userId))) {
                return "アカウントにサインインし直してください。";
            }
        } else if (!access.has_password) {
            return "セットが見つかりません。";
        } else if (!room.password) {
            const current = await readRoomToken();
            if (
                current?.roomId !== room.id ||
                !(await roomTokenIsCurrent(current.payload, access, userId))
            ) {
                return "パスワードを入力してください。";
            }
        } else {
            if (validatePassword(room.password))
                return "パスワードが正しくありません。";
            if (!turnstileToken)
                return "ロボットではないことを確認してください。";
            if (!(await verifyTurnstile(turnstileToken))) {
                return "ロボットではないことの確認に失敗しました。もう一度お試しください。";
            }

            const supabase = await createAdminClient();
            const { data, error } = await supabase.rpc(
                "read_room_password_hash",
                { p_room_id: room.id },
            );

            if (error || typeof data !== "string" || !data) {
                if (error && error.code !== "42501")
                    serverError(
                        "Room password lookup failed",
                        error,
                        "DB",
                        "room.password_lookup",
                    );
                return "セットのパスワードを確認できませんでした。";
            }
            if (!(await argon2.verify(data, room.password)))
                return "パスワードが正しくありません。";

            // Sign the generation read before verification. A concurrent
            // privacy/password change makes this credential unusable.
            await setAuthCookie(room.id, {
                room_auth_version: authVersion,
                room_access: "password",
            });
        }
    }

    // Persist the entry after authorization in the same server action.
    await recordAuthorizedRoomPlay(room.id, playMode);
    return null;
};

async function setOwnerAuthCookie(
    roomId: string,
    authVersion: number,
    userId: string,
) {
    const sessionId = await getVerifiedSessionIdForUser(userId);
    if (!sessionId) return false;
    await setAuthCookie(roomId, {
        room_auth_version: authVersion,
        room_owner_id: userId,
        room_owner_session_id: sessionId,
    });
    return true;
}

const setAuthCookie = async (id: string, accessClaims?: JWTPayload) => {
    const { privateKey, kid } = await getSigningKey("room_issue");

    const token = await new SignJWT({
        ...accessClaims,
        id,
        role: "authenticated",
    })
        .setProtectedHeader({
            alg: "ES256",
            kid,
            typ: "JWT",
        })
        .setIssuer("ei-typebomb")
        .setAudience("authenticated")
        .setIssuedAt()
        .setExpirationTime("4h")
        .sign(privateKey)
        .catch(() => {
            throw reportIssueFailure("room_issue", "JWT_ISSUE_FAILED");
        });

    const cookieStore = await cookies();

    cookieStore.set("jwt_token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 60 * 60 * 4,
        path: "/",
    });
};

/**
 * Signed identity for this one page instance. Never stored in cookies/localStorage:
 * two tabs share their room permission but receive different player identities.
 * Caller holds this token in memory and reuses it across socket reconnects.
 */
export const getClientSessionToken = async (): Promise<string> => {
    const auth = await readRoomToken(true);
    if (!auth) throw new Error("Room authorization is required");
    const { privateKey, kid } = await getSigningKey("session_issue");
    return new SignJWT({
        role: "client_session",
        roomId: auth.roomId,
        sessionId: randomUUID(),
    })
        .setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
        .setIssuer("ei-typebomb")
        .setAudience("ei-typebomb:client-session")
        .setIssuedAt()
        .setExpirationTime("4h")
        .sign(privateKey)
        .catch(() => {
            throw reportIssueFailure("session_issue", "JWT_ISSUE_FAILED");
        });
};

function reportIssueFailure(phase: AuthPhase, code: AuthCode) {
    serverError(
        "Room credentials could not be issued",
        { code },
        "AUTH",
        "room.issue_token",
    );
    const diagnostic = reportAuthDiagnostic(
        new AuthDiagnosticError(phase, code),
        "web",
        "issue",
    );
    return new Error(
        `Authentication credentials could not be issued (${diagnostic.diagnosticId})`,
    );
}

async function getSigningKey(phase: AuthPhase) {
    try {
        const { jwk: publicJwk, kid } = readPublicJwtConfig(
            process.env.ETB_GAME_JWT_PUBLIC,
            process.env.JWT_KEY_ID,
        );
        const raw = process.env.ETB_GAME_JWT_PRIVATE;
        if (!raw?.trim())
            throw new JwtConfigError("JWT_CONFIG_PRIVATE_KEY_MISSING");

        if (raw.trimStart().startsWith("{")) {
            const jwk = parseEtbJwk(raw, "private");
            assertMatchingJwtKeys(jwk, publicJwk, kid);
            return { privateKey: await importJWK(jwk, "ES256"), kid };
        }

        // Existing deployments may still use a PEM private key.
        if (!raw.trimStart().startsWith("-----BEGIN "))
            throw new JwtConfigError("JWT_CONFIG_PRIVATE_FORMAT_INVALID");
        const normalizedPem = raw.replace(/\\n/g, "\n");
        const key = createPrivateKey(normalizedPem);
        const jwk = parseEtbJwk(
            JSON.stringify(key.export({ format: "jwk" })),
            "private",
        );
        assertMatchingJwtKeys(jwk, publicJwk, kid);
        const pkcs8 = key.export({ type: "pkcs8", format: "pem" }).toString();
        return { privateKey: await importPKCS8(pkcs8, "ES256"), kid };
    } catch (error) {
        throw reportIssueFailure(
            phase,
            jwtConfigDiagnostic(
                error,
                phase,
                "JWT_CONFIG_PRIVATE_IMPORT_FAILED",
            ).diagnosticCode,
        );
    }
}
