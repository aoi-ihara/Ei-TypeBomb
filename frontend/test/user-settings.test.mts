import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_USER_SETTINGS, resolveUserSettings } from "../lib/user-settings";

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
