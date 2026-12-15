/** Runtime-independent validation for the ES256 signing/verification configuration. */
export type EtbJwk = {
    kty: "EC";
    crv: "P-256";
    x: string;
    y: string;
    d?: string;
    kid?: string;
    alg?: string;
    use?: string;
    key_ops?: string[];
};

export const JWT_CONFIG_CODES = [
    "JWT_CONFIG_PUBLIC_KEY_MISSING",
    "JWT_CONFIG_PRIVATE_KEY_MISSING",
    "JWT_CONFIG_PUBLIC_JSON_INVALID",
    "JWT_CONFIG_PRIVATE_JSON_INVALID",
    "JWT_CONFIG_INVALID_JWK",
    "JWT_CONFIG_INVALID_CURVE",
    "JWT_CONFIG_INVALID_ALGORITHM",
    "JWT_CONFIG_INVALID_COORDINATES",
    "JWT_CONFIG_INVALID_KID",
    "JWT_CONFIG_KID_MISSING",
    "JWT_CONFIG_KID_MISMATCH",
    "JWT_CONFIG_PRIVATE_KID_MISMATCH",
    "JWT_CONFIG_PUBLIC_CONTAINS_PRIVATE",
    "JWT_CONFIG_PRIVATE_COMPONENT_INVALID",
    "JWT_CONFIG_INVALID_KEY_OPS",
    "JWT_CONFIG_INVALID_KEY_USE",
    "JWT_CONFIG_KEY_PAIR_MISMATCH",
    "JWT_CONFIG_PRIVATE_FORMAT_INVALID",
    "JWT_CONFIG_PUBLIC_IMPORT_FAILED",
    "JWT_CONFIG_PRIVATE_IMPORT_FAILED",
] as const;
export type JwtConfigCode = (typeof JWT_CONFIG_CODES)[number];

/** Fixed diagnostic codes and developer-authored messages only. Never attach raw errors. */
export class JwtConfigError extends Error {
    constructor(
        readonly diagnosticCode: JwtConfigCode,
        message: string = diagnosticCode,
    ) {
        super(message);
    }
}

const coordinate = /^[A-Za-z0-9_-]{43}$/;

export function parseEtbJwk(
    raw: string | undefined,
    kind: "public" | "private",
): EtbJwk {
    if (!raw?.trim())
        throw new JwtConfigError(
            kind === "public"
                ? "JWT_CONFIG_PUBLIC_KEY_MISSING"
                : "JWT_CONFIG_PRIVATE_KEY_MISSING",
            "JWT " + kind + " key is not configured",
        );
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        // Never include JSON.parse errors: they can contain private key material.
        throw new JwtConfigError(
            kind === "public"
                ? "JWT_CONFIG_PUBLIC_JSON_INVALID"
                : "JWT_CONFIG_PRIVATE_JSON_INVALID",
            "Invalid JWT " + kind + " JWK JSON",
        );
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new JwtConfigError("JWT_CONFIG_INVALID_JWK", "Invalid JWT JWK");
    const key = value as Record<string, unknown>;
    if (key.kty !== "EC" || key.crv !== "P-256")
        throw new JwtConfigError(
            "JWT_CONFIG_INVALID_CURVE",
            "Invalid ES256 JWT JWK curve",
        );
    if (key.alg !== undefined && key.alg !== "ES256")
        throw new JwtConfigError("JWT_CONFIG_INVALID_ALGORITHM");
    if (
        typeof key.x !== "string" ||
        !coordinate.test(key.x) ||
        typeof key.y !== "string" ||
        !coordinate.test(key.y)
    )
        throw new JwtConfigError("JWT_CONFIG_INVALID_COORDINATES");
    if (key.use !== undefined && key.use !== "sig")
        throw new JwtConfigError("JWT_CONFIG_INVALID_KEY_USE");
    if (
        key.kid !== undefined &&
        (typeof key.kid !== "string" || !key.kid.trim())
    )
        throw new JwtConfigError("JWT_CONFIG_INVALID_KID");
    if (kind === "public" && "d" in key)
        throw new JwtConfigError(
            "JWT_CONFIG_PUBLIC_CONTAINS_PRIVATE",
            "JWT public JWK must not contain private key material",
        );
    if (
        kind === "private" &&
        (typeof key.d !== "string" || !coordinate.test(key.d))
    )
        throw new JwtConfigError(
            "JWT_CONFIG_PRIVATE_COMPONENT_INVALID",
            "JWT private JWK is missing its private component",
        );
    if (
        key.key_ops !== undefined &&
        (!Array.isArray(key.key_ops) ||
            !key.key_ops.every((op) => typeof op === "string") ||
            !key.key_ops.includes(kind === "public" ? "verify" : "sign"))
    )
        throw new JwtConfigError(
            "JWT_CONFIG_INVALID_KEY_OPS",
            "Invalid JWT JWK key operations",
        );
    return value as EtbJwk;
}

export function resolveJwtKeyId(key: EtbJwk, legacyKid?: string): string {
    if (key.kid && legacyKid && key.kid !== legacyKid)
        throw new JwtConfigError(
            "JWT_CONFIG_KID_MISMATCH",
            "JWT JWK kid conflicts with JWT_KEY_ID",
        );
    const kid = key.kid ?? legacyKid;
    if (!kid?.trim())
        throw new JwtConfigError(
            "JWT_CONFIG_KID_MISSING",
            "JWT key ID is not configured",
        );
    return kid;
}

export function readPublicJwtConfig(raw?: string, legacyKid?: string) {
    const jwk = parseEtbJwk(raw, "public");
    return { jwk, kid: resolveJwtKeyId(jwk, legacyKid) };
}

export function assertMatchingJwtKeys(
    privateJwk: EtbJwk,
    publicJwk: EtbJwk,
    kid: string,
): void {
    if (privateJwk.kid !== undefined && privateJwk.kid !== kid)
        throw new JwtConfigError(
            "JWT_CONFIG_PRIVATE_KID_MISMATCH",
            "Private JWK kid conflicts with public key ID",
        );
    if (privateJwk.x !== publicJwk.x || privateJwk.y !== publicJwk.y)
        throw new JwtConfigError(
            "JWT_CONFIG_KEY_PAIR_MISMATCH",
            "JWT public and private keys do not match",
        );
}
