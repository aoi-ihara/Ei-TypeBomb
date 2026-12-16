import assert from "node:assert/strict";
import test from "node:test";
import {
    exportJWK,
    generateKeyPair,
    importJWK,
    jwtVerify,
    SignJWT,
} from "jose";
import {
    assertMatchingJwtKeys,
    parseEtbJwk,
    readPublicJwtConfig,
} from "../../shared/jwtKeys";
import { ROOM_JWT_POLICY, SESSION_JWT_POLICY } from "../../shared/jwtPolicy";

test("JWK configuration signs and verifies both JWT types using embedded kid", async () => {
    const pair = await generateKeyPair("ES256", { extractable: true });
    const pub = { ...(await exportJWK(pair.publicKey)), kid: "beta-key" };
    const priv = { ...(await exportJWK(pair.privateKey)), kid: "beta-key" };
    const { jwk, kid } = readPublicJwtConfig(JSON.stringify(pub));
    const privateJwk = parseEtbJwk(JSON.stringify(priv), "private");
    assertMatchingJwtKeys(privateJwk, jwk, kid);
    const signing = await importJWK(privateJwk, "ES256");
    const verification = await importJWK(jwk, "ES256");
    for (const policy of [ROOM_JWT_POLICY, SESSION_JWT_POLICY]) {
        const token = await new SignJWT({})
            .setProtectedHeader({ alg: "ES256", kid })
            .setIssuer(policy.issuer)
            .setAudience(policy.audience)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(signing);
        assert.equal(
            (await jwtVerify(token, verification, policy)).protectedHeader.kid,
            "beta-key",
        );
    }
    assert.equal(
        readPublicJwtConfig(JSON.stringify(pub), "beta-key").kid,
        "beta-key",
    );
    assert.equal(
        readPublicJwtConfig(
            JSON.stringify(await exportJWK(pair.publicKey)),
            "legacy",
        ).kid,
        "legacy",
    );
    assert.throws(
        () => readPublicJwtConfig(JSON.stringify(pub), "production-key"),
        /conflicts/,
    );
    assert.throws(
        () => readPublicJwtConfig(JSON.stringify(priv)),
        /private key material/,
    );
    assert.throws(
        () => parseEtbJwk(JSON.stringify(pub), "private"),
        /private component/,
    );
    assert.throws(
        () => readPublicJwtConfig(JSON.stringify({ ...pub, crv: "P-384" })),
        /Invalid ES256/,
    );
    assert.throws(
        () =>
            readPublicJwtConfig(
                JSON.stringify({ kty: "oct", k: "not-an-ec-key" }),
            ),
        /Invalid ES256/,
    );
    const other = await generateKeyPair("ES256", { extractable: true });
    const otherPrivate = parseEtbJwk(
        JSON.stringify(await exportJWK(other.privateKey)),
        "private",
    );
    assert.throws(
        () => assertMatchingJwtKeys(otherPrivate, jwk, kid),
        /do not match/,
    );
    assert.throws(
        () => assertMatchingJwtKeys({ ...privateJwk, kid: "other" }, jwk, kid),
        /conflicts/,
    );
    assert.throws(
        () => parseEtbJwk("{private-material", "private"),
        /^Error: Invalid JWT private JWK JSON$/,
    );
});
