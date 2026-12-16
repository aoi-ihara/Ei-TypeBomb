import { ROOM_JWT_POLICY, SESSION_JWT_POLICY } from "../../../shared/jwtPolicy";
import { importJWK, jwtVerify } from "jose";
import { readPublicJwtConfig } from "../../../shared/jwtKeys";
import { canReadPlayableRoom } from "../../../shared/roomAccess";
import { getAuthenticatedRoomId } from "../../../shared/roomJwt";
import { getVerifiedSessionId } from "../../../shared/sessionJwt";
import {
    AuthDiagnosticError,
    jwtDiagnostic,
    jwtConfigDiagnostic,
    type AuthPhase,
} from "../../../shared/authDiagnostics";
import type { Env } from "../types";

async function getVerificationKey(env: Env, phase: AuthPhase) {
    try {
        const { jwk, kid } = readPublicJwtConfig(
            env.ETB_GAME_JWT_PUBLIC,
            env.JWT_KEY_ID,
        );
        return { key: await importJWK(jwk, "ES256"), kid };
    } catch (error) {
        throw jwtConfigDiagnostic(error, phase);
    }
}

export async function verifySignedRoomToken(
    token: string,
    env: Env,
): Promise<string> {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("room_token", "JWT_MISSING");
    try {
        const { key, kid } = await getVerificationKey(env, "room_token");
        const { payload, protectedHeader } = await jwtVerify(
            token,
            key,
            ROOM_JWT_POLICY,
        );
        return getAuthenticatedRoomId(payload, protectedHeader.kid, kid);
    } catch (error) {
        throw jwtDiagnostic(error, "room_token");
    }
}

export async function requireRoomAccess(
    roomId: string,
    token: string,
    env: Env,
): Promise<void> {
    if (!(await canReadPlayableRoom(roomId, token, env)))
        throw new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED");
}

export async function verifyRoomToken(
    token: string,
    env: Env,
): Promise<string> {
    const roomId = await verifySignedRoomToken(token, env);
    await requireRoomAccess(roomId, token, env);
    return roomId;
}

export async function verifyClientSessionToken(
    token: string,
    roomId: string,
    env: Env,
): Promise<string> {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("session_token", "JWT_MISSING");
    try {
        const { key, kid } = await getVerificationKey(env, "session_token");
        const { payload, protectedHeader } = await jwtVerify(
            token,
            key,
            SESSION_JWT_POLICY,
        );
        return getVerifiedSessionId(payload, protectedHeader.kid, kid, roomId);
    } catch (error) {
        throw jwtDiagnostic(error, "session_token");
    }
}
