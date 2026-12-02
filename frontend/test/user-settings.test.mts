import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("the shared game settings dialog is mounted only for guests", () => {
    const source = readFileSync(new URL("../components/settings/GameSettings.tsx", import.meta.url), "utf8");
    assert.match(source, /if \(authStatus !== "guest"\) return null;\s*return <GuestGameSettings \{\.\.\.props\} \/>;/);
    for (const mode of ["online", "offline"]) {
        const page = readFileSync(new URL(`../app/(game)/[link]/${mode}/Client.tsx`, import.meta.url), "utf8");
        assert.match(page, /<GameSettings\b/);
    }
});

test("offline browser fixture uses shared settings instead of removed initial props", () => {
    const source = readFileSync(new URL("./browser/selection-fixture.tsx", import.meta.url), "utf8");
    assert.match(source, /<UserSettingsProvider>\s*<OfflineClient\b/);
    assert.doesNotMatch(source, /initialBackgroundMusic|initialSounDeffects/);
    const server = readFileSync(new URL("./browser/selection-server.mjs", import.meta.url), "utf8");
    assert.match(server, /path === "@\/lib\/db\/client"/);
    assert.match(server, /guest fixture must not query settings/);
});
