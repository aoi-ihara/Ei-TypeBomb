import { test } from "node:test";
import assert from "node:assert/strict";
import { canReadPlayableRoom } from "../../shared/roomAccess";

test("room access errors expose only allowlisted codes, never upstream messages", async () => {
    const original = globalThis.fetch;
    try {
        const env = {
            NEXT_PUBLIC_ETB_API_SUPABASE_URL: "https://example.com",
            NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE: "test-key",
        };
        for (const [body, expected] of [
            [
                JSON.stringify({
                    code: "PGRST301",
                    message: "private diagnostic",
                }),
                "PGRST301",
            ],
            [
                JSON.stringify({
                    code: "private diagnostic",
                    message: "private diagnostic",
                }),
                "unknown",
            ],
            [JSON.stringify({ code: 301 }), "unknown"],
            ["null", "unknown"],
            ["invalid json", "unknown"],
        ]) {
            globalThis.fetch = async () => new Response(body, { status: 401 });
            await assert.rejects(canReadPlayableRoom("room", "token", env), {
                message:
                    "Room access lookup failed: HTTP 401, code=" + expected,
            });
        }
        globalThis.fetch = async () =>
            new Response(JSON.stringify([{ id: "room" }]));
        assert.equal(await canReadPlayableRoom("room", "token", env), true);
        globalThis.fetch = async () => new Response("[]");
        assert.equal(await canReadPlayableRoom("room", "token", env), false);
    } finally {
        globalThis.fetch = original;
    }
});
