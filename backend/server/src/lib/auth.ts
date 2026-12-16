import "dotenv/config";
import { logLocalAuthFailure } from "./console";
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
    reportAuthDiagnostic,
    type AuthPhase,
} from "../../../shared/authDiagnostics";

function loadPublicConfig() {
    try {
        return readPublicJwtConfig(
            process.env.ETB_GAME_JWT_PUBLIC,
            process.env.JWT_KEY_ID,
        );
    } catch (error) {
        const failure = jwtConfigDiagnostic(error, "room_token");
        reportAuthDiagnostic(
            failure,
            "node",
            "credentials",
            logLocalAuthFailure,
        );
        throw failure;
    }
}
const { jwk, kid: KEY_ID } = loadPublicConfig();
const publicKeyPromise = importJWK(jwk, "ES256");
// Observe a rejected import at startup even before the first request.
void publicKeyPromise.catch(() => undefined);

async function getVerificationKey(phase: AuthPhase) {
    try {
        return await publicKeyPromise;
    } catch (error) {
        throw jwtConfigDiagnostic(error, phase);
    }
}

async function requireSignedRoomToken(token: string): Promise<string> {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("room_token", "JWT_MISSING");
    try {
        const { payload, protectedHeader } = await jwtVerify(
            token,
            await getVerificationKey("room_token"),
            ROOM_JWT_POLICY,
        );
        return getAuthenticatedRoomId(payload, protectedHeader.kid, KEY_ID);
    } catch (error) {
        throw jwtDiagnostic(error, "room_token");
    }
}

// Existing page-exit callers intentionally retain their null-on-rejection contract.
export const verifySignedRoomToken = async (
    token: string,
): Promise<string | null> => {
    try {
        return await requireSignedRoomToken(token);
    } catch (error) {
        reportAuthDiagnostic(
            jwtDiagnostic(error, "room_token"),
            "node",
            "leave",
            logLocalAuthFailure,
        );
        return null;
    }
};

export const requireVerifiedRoomToken = async (
    token: string,
): Promise<string> => {
    const roomId = await requireSignedRoomToken(token);
    const allowed = await canReadPlayableRoom(roomId, token, {
        NEXT_PUBLIC_ETB_API_SUPABASE_URL: process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL,
        NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE:
            process.env.NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE,
    });
    if (!allowed)
        throw new AuthDiagnosticError("room_access", "ROOM_ACCESS_DENIED");
    return roomId;
};

// Retain the existing exported API for callers expecting a nullable room ID.
export const verifyToken = async (token: string): Promise<string | null> => {
    try {
        return await requireVerifiedRoomToken(token);
    } catch (error) {
        if (
            error instanceof AuthDiagnosticError &&
            (error.phase === "room_token" ||
                error.diagnosticCode === "ROOM_ACCESS_DENIED")
        )
            return null;
        throw error;
    }
};

/** A session JWT cannot be used to join a room. */
export const verifyClientSessionToken = async (
    token: string,
    roomId: string,
): Promise<string> => {
    if (typeof token !== "string" || !token)
        throw new AuthDiagnosticError("session_token", "JWT_MISSING");
    try {
        const { payload, protectedHeader } = await jwtVerify(
            token,
            await getVerificationKey("session_token"),
            SESSION_JWT_POLICY,
        );
        return getVerifiedSessionId(
            payload,
            protectedHeader.kid,
            KEY_ID,
            roomId,
        );
    } catch (error) {
        throw jwtDiagnostic(error, "session_token");
    }
};
