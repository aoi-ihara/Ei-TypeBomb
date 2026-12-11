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

const coordinate = /^[A-Za-z0-9_-]{43}$/;

export function parseEtbJwk(raw: string | undefined, kind: "public" | "private"): EtbJwk {
    if (!raw) throw new Error("JWT " + kind + " key is not configured");
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        // Never include JSON.parse errors: they can contain private key material.
        throw new Error("Invalid JWT " + kind + " JWK JSON");
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Invalid JWT JWK");
    const key = value as Record<string, unknown>;
    if (key.kty !== "EC" || key.crv !== "P-256" ||
        typeof key.x !== "string" || !coordinate.test(key.x) ||
        typeof key.y !== "string" || !coordinate.test(key.y) ||
        (key.alg !== undefined && key.alg !== "ES256") ||
        (key.use !== undefined && key.use !== "sig") ||
        (key.kid !== undefined && (typeof key.kid !== "string" || !key.kid.trim())))
        throw new Error("Invalid ES256 JWT JWK");
    if (kind === "public" && "d" in key)
        throw new Error("JWT public JWK must not contain private key material");
    if (kind === "private" && (typeof key.d !== "string" || !coordinate.test(key.d)))
        throw new Error("JWT private JWK is missing its private component");
    if (key.key_ops !== undefined &&
        (!Array.isArray(key.key_ops) || !key.key_ops.every(op => typeof op === "string") ||
            !key.key_ops.includes(kind === "public" ? "verify" : "sign")))
        throw new Error("Invalid JWT JWK key operations");
    return value as EtbJwk;
}

export function resolveJwtKeyId(key: EtbJwk, legacyKid?: string): string {
    if (key.kid && legacyKid && key.kid !== legacyKid)
        throw new Error("JWT JWK kid conflicts with JWT_KEY_ID");
    const kid = key.kid ?? legacyKid;
    if (!kid?.trim()) throw new Error("JWT key ID is not configured");
    return kid;
}

export function readPublicJwtConfig(raw?: string, legacyKid?: string) {
    const jwk = parseEtbJwk(raw, "public");
    return { jwk, kid: resolveJwtKeyId(jwk, legacyKid) };
}

export function assertMatchingJwtKeys(privateJwk: EtbJwk, publicJwk: EtbJwk, kid: string): void {
    resolveJwtKeyId(privateJwk, kid);
    if (privateJwk.x !== publicJwk.x || privateJwk.y !== publicJwk.y)
        throw new Error("JWT public and private keys do not match");
}
