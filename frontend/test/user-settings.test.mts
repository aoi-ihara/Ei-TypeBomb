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
        const page = readFileSync(new URL(`../components/game/${mode}/Client.tsx`, import.meta.url), "utf8");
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

test("account settings use protected nested pages with directional navigation", () => {
    const readRoute = (path: string) => readFileSync(
        new URL("../app/(auth)/account/settings/" + path, import.meta.url),
        "utf8",
    );
    const index = readRoute("page.tsx");
    assert.doesNotMatch(index, /<UserSettings\b/);
    for (const section of ["audio", "appearance"]) {
        assert.ok(index.includes('href="/account/settings/' + section + '"'));
        const link = index.split('href="/account/settings/' + section + '"')[1];
        assert.match(link, /^\s+navigation="push"/);
        const page = readRoute(section + "/page.tsx");
        assert.match(page, /<AccountPage[^>]+backLink="\/account\/settings"/);
        assert.ok(page.includes('<UserSettings section="' + section + '" />'));
    }
});

test("account settings sections partition all existing settings without duplication", () => {
    const source = readFileSync(
        new URL("../components/account/settings/UserSettings.tsx", import.meta.url),
        "utf8",
    );
    const keys = (section: string) => {
        const group = source.match(new RegExp(section + ": \\[([\\s\\S]*?)\\]"));
        assert.ok(group);
        return [...group[1].matchAll(/key: "([^"]+)"/g)].map(match => match[1]);
    };
    const audio = keys("audio");
    const appearance = keys("appearance");
    assert.deepEqual(audio, [
        "background_musics", "sound_effects", "read_question_aloud", "read_answer_aloud",
    ]);
    assert.deepEqual(appearance, ["custom_cursor"]);
    assert.deepEqual([...audio, ...appearance].sort(), Object.keys(DEFAULT_USER_SETTINGS).sort());
    assert.match(source, /rows\[section\]\.map/);
    assert.match(source, /setSetting\(key, value\)/);
});

test("account information is a top-level sidebar page with official external links", () => {
    const readRoute = (path: string) => readFileSync(
        new URL("../app/(auth)/account/" + path, import.meta.url),
        "utf8",
    );
    const layout = readRoute("layout.tsx");
    assert.match(layout, /\{ label: "情報", iconName: "info", href: "\/account\/info" \}/);
    assert.doesNotMatch(readRoute("settings/page.tsx"), /href="\/account\/(settings\/)?info"/);

    const page = readRoute("info/page.tsx");
    assert.ok(page.includes('<AccountPage title="情報">'));
    for (const href of [
        "https://github.com/aoi-ihara/Ei-TypeBomb",
        "https://status.ei-typebomb.com/ja",
        "https://github.com/aoi-ihara/Ei-TypeBomb/releases",
    ]) {
        assert.ok(page.includes('href="' + href + '"'));
    }
    assert.doesNotMatch(page, /backLink=|navigation="push"/);
});
