import "dotenv/config";
import { ROOM_JWT_POLICY, SESSION_JWT_POLICY } from "../../../shared/jwtPolicy";
import { importJWK, jwtVerify } from "jose";
import { readPublicJwtConfig } from "../../../shared/jwtKeys";
import { canReadPlayableRoom } from "../../../shared/roomAccess";
import { getAuthenticatedRoomId } from "../../../shared/roomJwt";
import { getVerifiedSessionId } from "../../../shared/sessionJwt";

const { jwk, kid: KEY_ID } = readPublicJwtConfig(process.env.JWT_PUBLIC_KEY, process.env.JWT_KEY_ID);
const publicKeyPromise = importJWK(jwk, "ES256");

export const verifySignedRoomToken = async (jwtToken: string): Promise<string | null> => {
    try {
        const publicKey = await publicKeyPromise;
        const { payload, protectedHeader } = await jwtVerify(
            jwtToken,
            publicKey,
            ROOM_JWT_POLICY,
        );
        return getAuthenticatedRoomId(payload, protectedHeader.kid, KEY_ID);
    } catch {
        console.error("JWT verification failed");
        return null;
    }
};

export const verifyToken = async (jwtToken: string): Promise<string | null> => {
    const roomId = await verifySignedRoomToken(jwtToken);
    if (!roomId) return null;
    const allowed = await canReadPlayableRoom(roomId, jwtToken, {
        NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    });
    return allowed ? roomId : null;
};

/** A session JWT cannot be used to join a room; it only binds a verified room authorization to one browser tab. */
export const verifyClientSessionToken = async (
    token: string,
    roomId: string,
): Promise<string> => {
    const { payload, protectedHeader } = await jwtVerify(
        token,
        await publicKeyPromise,
        SESSION_JWT_POLICY,
    );
    return getVerifiedSessionId(payload, protectedHeader.kid, KEY_ID, roomId);
};
