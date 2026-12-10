import assert from "node:assert/strict";
import test from "node:test";
import { validateDisplayName as validateSocketName } from "../../backend/shared/validation";
import { validateDisplayName as validateProfileName } from "../lib/auth/validator";

test("profile names follow the online socket name limits", () => {
    for (const name of ["プレイヤー", "🙂".repeat(25)]) {
        assert.equal(validateProfileName(` ${name} `), null);
        assert.equal(validateSocketName(name), name);
    }
    for (const name of ["Coder 👩‍💻", "🙂".repeat(26), "a\nb"]) {
        assert.ok(validateProfileName(name));
        assert.throws(() => validateSocketName(name));
    }
    assert.ok(validateProfileName("  "));
    assert.equal(validateSocketName(""), "プレイヤー");
});
