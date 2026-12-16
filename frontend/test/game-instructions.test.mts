import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GameInstructions } from "../components/game/GameInstructions";
import type { OfflineAnswerMode } from "../lib/answer-mode";

function instructions(
    formats: OfflineAnswerMode[],
    online = false,
    showSync = false,
) {
    return renderToStaticMarkup(
        createElement(GameInstructions, { formats, online, showSync }),
    );
}

test("offline instructions are specific to the actual study formats", () => {
    const typing = instructions(["input"]);
    assert.match(typing, /ローマ字/);
    assert.match(typing, /スペースキーを2回押す/);
    assert.doesNotMatch(typing, /数字キーの1〜4|斜線部分/);

    const selection = instructions(["selection"]);
    assert.match(selection, /数字キーの1〜4/);
    assert.match(selection, /分からない/);
    assert.doesNotMatch(selection, /ローマ字|斜線部分/);

    const card = instructions(["card"]);
    assert.match(card, /斜線部分/);
    assert.match(card, /左矢印キーまたは1/);
    assert.match(card, /右矢印キーまたは2/);
    assert.match(card, /続ける/);
    assert.doesNotMatch(card, /ローマ字|数字キーの1〜4/);
});

test("mixed formats and guest sync instructions are conditional", () => {
    const mixed = instructions(
        ["input", "selection", "card", "input"],
        false,
        true,
    );
    assert.match(mixed, /学習形式が切り替わる/);
    assert.equal(mixed.match(/ローマ字/g)?.length, 1);
    assert.match(mixed, /数字キーの1〜4/);
    assert.match(mixed, /斜線部分/);
    assert.match(mixed, /学習データが同期/);
    assert.doesNotMatch(instructions(["card"]), /学習データが同期/);
});

test("online waiting instructions describe only playable formats and online hints", () => {
    const typing = instructions(["input"], true);
    assert.match(typing, /制限時間内/);
    assert.match(typing, /ヒントが自動的に表示/);
    assert.doesNotMatch(typing, /スペースキーを2回押す/);

    const selection = instructions(["selection"], true);
    assert.match(selection, /数字キーの1〜4/);
    assert.doesNotMatch(selection, /ローマ字|分からない|ヒントが自動的/);
});

test("offline entry always requires an explicit start regardless of the URL or format", () => {
    const page = readFileSync(
        new URL("../components/game/offline/RoomPlayPage.tsx", import.meta.url),
        "utf8",
    );
    const client = readFileSync(
        new URL("../components/game/offline/Client.tsx", import.meta.url),
        "utf8",
    );
    assert.doesNotMatch(page, /autoStart/);
    assert.doesNotMatch(
        client,
        /autoStart|requestAnimationFrame\(startFromInstructions\)/,
    );
    assert.match(client, /memoryReady && showInstructions \?/);
    assert.match(client, /onClick=\{startFromInstructions\}/);
    assert.match(client, /startFromInstructions\(\);/);
});
