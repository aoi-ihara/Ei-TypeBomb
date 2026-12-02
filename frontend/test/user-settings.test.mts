import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_USER_SETTINGS, resolveUserSettings, isCustomCursorActive } from "../lib/user-settings";

test("missing settings use the database defaults", () => {
    assert.deepEqual(resolveUserSettings(null), {
        background_musics: false,
        sound_effects: true,
        custom_cursor: true,
        read_question_aloud: true,
        read_answer_aloud: true,
    });
    assert.deepEqual(resolveUserSettings(null), DEFAULT_USER_SETTINGS);
});

test("explicit false and independent audio settings are preserved", () => {
    assert.deepEqual(resolveUserSettings({
        background_musics: true, sound_effects: false, custom_cursor: false,
        read_question_aloud: false, read_answer_aloud: true,
    }), {
        background_musics: true, sound_effects: false, custom_cursor: false,
        read_question_aloud: false, read_answer_aloud: true,
    });
});

test("custom cursor is active only for enabled mouse input", () => {
    for (const pointerType of ["mouse", "touch", "pen", ""]) {
        assert.equal(isCustomCursorActive(false, pointerType), false);
        assert.equal(isCustomCursorActive(true, pointerType), pointerType === "mouse");
    }
});
