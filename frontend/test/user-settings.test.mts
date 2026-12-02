import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_USER_SETTINGS, resolveUserSettings } from "../lib/user-settings";

test("missing settings use the database defaults", () => {
    assert.deepEqual(resolveUserSettings(null), DEFAULT_USER_SETTINGS);
});

test("explicit false and independent speech settings are preserved", () => {
    assert.deepEqual(resolveUserSettings({
        sound_effects: false, custom_cursor: false, read_answer_aloud: true,
    }), {
        sound_effects: false, custom_cursor: false,
        read_question_aloud: false, read_answer_aloud: true,
    });
});
