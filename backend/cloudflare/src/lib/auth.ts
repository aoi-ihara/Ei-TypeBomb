import { ROOM_JWT_POLICY, SESSION_JWT_POLICY } from "../../../shared/jwtPolicy";
import { importJWK, jwtVerify, type JWK } from "jose";
import { canReadPlayableRoom } from "../../../shared/roomAccess";
import { getAuthenticatedRoomId } from "../../../shared/roomJwt";
import { getVerifiedSessionId } from "../../../shared/sessionJwt";
import { AuthDiagnosticError, jwtDiagnostic, type AuthPhase } from "../../../shared/authDiagnostics";
import type { Env } from "../types";

async function getVerificationKey(env: Env, phase: AuthPhase) {
    try {
        if (!env.JWT_KEY_ID || !env.JWT_PUBLIC_KEY) throw new Error();
        return await importJWK(JSON.parse(env.JWT_PUBLIC_KEY) as JWK, "ES256");
    } catch { throw new AuthDiagnosticError(phase, "JWT_CONFIG_INVALID"); }
}

export async function verifySignedRoomToken(token: string, env: Env): Promise<string> {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("room_token", "JWT_MISSING");
    try {
        const { payload, protectedHeader } = await jwtVerify(
            token, await getVerificationKey(env, "room_token"), ROOM_JWT_POLICY,
        );
        return getAuthenticatedRoomId(payload, protectedHeader.kid, env.JWT_KEY_ID);
    } catch (error) { throw jwtDiagnostic(error, "room_token"); }
}

export async function requireRoomAccess(roomId: string, token: string, env: Env): Promise<void> {
    if (!(await canReadPlayableRoom(roomId, token, env)))
        throw new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED");
}

export async function verifyRoomToken(token: string, env: Env): Promise<string> {
    const roomId = await verifySignedRoomToken(token, env);
    await requireRoomAccess(roomId, token, env);
    return roomId;
}

export async function verifyClientSessionToken(
    token: string, roomId: string, env: Env,
): Promise<string> {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("session_token", "JWT_MISSING");
    try {
        const { payload, protectedHeader } = await jwtVerify(
            token, await getVerificationKey(env, "session_token"), SESSION_JWT_POLICY,
        );
        return getVerifiedSessionId(payload, protectedHeader.kid, env.JWT_KEY_ID, roomId);
    } catch (error) { throw jwtDiagnostic(error, "session_token"); }
}
