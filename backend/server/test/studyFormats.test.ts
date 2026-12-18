import assert from "node:assert/strict";
import test from "node:test";
import {
    applyGameEvent,
    DEFAULT_GAME_RULES,
    type GameEvent,
} from "../../shared/game";
import { roomFromRow } from "../../shared/room";
import {
    getOnlineStudyFormat,
    onlineChoiceOptions,
    type DisablableFormat,
    type StudyAnswer,
} from "../../shared/study-formats";
import type { GameState, Item } from "../../shared/types";
import { parseClientEvent } from "../../shared/validation";

const items: Item[] = [
    {
        id: "0",
        type: "typed_recall",
        prompt: "cat",
        answer: "猫",
        readings: ["ねこ"],
    },
    { id: "1", type: "typed_recall", prompt: "school", answer: "学校" },
];

test("online uses the first permitted, feasible format for each question", () => {
    const matrix = [
        [[], ["typing", "multiple_choice"]],
        [["typing"], ["multiple_choice", "multiple_choice"]],
        [["multiple_choice"], ["typing", "flashcard"]],
        [
            ["typing", "multiple_choice"],
            ["flashcard", "flashcard"],
        ],
    ] as const;
    for (const [disabled, formats] of matrix) {
        assert.deepEqual(
            items.map((item) => getOnlineStudyFormat(item, items, disabled)),
            formats,
        );
    }
    assert.equal(getOnlineStudyFormat(items[1], [items[1]]), "flashcard");
    assert.equal(
        getOnlineStudyFormat(items[0], [items[0]], ["typing"]),
        "flashcard",
    );
    assert.equal(
        getOnlineStudyFormat(items[1], [
            items[1],
            { ...items[1], id: "different" },
        ]),
        "flashcard",
    );
});

type WordEvent = Extract<GameEvent, { type: "word:success" }>;
function active(disabledFormats: DisablableFormat[], wordIndex = 0): GameState {
    const bomb = {
        id: "bomb",
        holder: 0,
        status: 1,
        at: 10_000,
        turn: 4,
        wordIndex,
    };
    return {
        room: {
            id: "room",
            gameId: "game",
            users: [{ id: "a" }, { id: "b" }],
            items,
            disabledFormats,
            gameDuration: 20,
            isStart: true,
            bombs: [bomb],
            bombHolder: 0,
            bombStatus: 1,
            wordIndex,
        },
        revision: 5,
        bombAt: bomb.at,
    };
}

const apply = (state: GameState, event: GameEvent, now = 6_000) =>
    applyGameEvent(state, event, {
        now,
        random: () => 0,
        rules: DEFAULT_GAME_RULES,
    });

const submit = (answer: StudyAnswer, playerId = "a"): WordEvent => ({
    type: "word:success",
    playerId,
    submission: { ...answer, gameId: "game", bombId: "bomb", turn: 4 },
});

test("card completion passes exactly one current bomb with no score or timer change", () => {
    const room = active(["typing", "multiple_choice"]);
    const pass = submit({ format: "flashcard" });
    const result = apply(room, pass);
    assert.equal(result.state.room.bombs?.[0].holder, 1);
    assert.equal(result.state.room.bombs?.[0].turn, 5);
    assert.equal(result.state.room.bombs?.[0].at, room.bombAt);
    assert.equal(result.state.room.bombs?.[0].status, 1);
    assert.equal(result.state.room.bombs?.[0].wordIndex, 1);
    assert.ok(
        result.effects.some(
            (effect) =>
                effect.type === "broadcast" &&
                effect.packet.event === "room:broadcast",
        ),
    );

    for (const invalid of [
        submit({ format: "flashcard" }, "b"),
        submit({ format: "typing", value: "ねこ" }),
        submit({ format: "multiple_choice", option: 0 }),
        { type: "word:success", playerId: "a" } as const,
        { ...pass, submission: { ...pass.submission!, gameId: "previous" } },
    ])
        assert.equal(apply(room, invalid).state, room);
    assert.equal(
        apply(result.state, { ...pass, playerId: "b" }).state,
        result.state,
    );
    const atIntermediateDeadline = apply(room, pass, room.bombAt);
    assert.equal(atIntermediateDeadline.state.room.bombs?.[0].holder, 1);
    assert.equal(atIntermediateDeadline.state.room.bombs?.[0].turn, 5);
    const finalDeadline = active(["typing", "multiple_choice"]);
    finalDeadline.room.bombs![0].status = 4;
    finalDeadline.room.bombStatus = 4;
    assert.equal(
        apply(finalDeadline, pass, finalDeadline.bombAt).state,
        finalDeadline,
    );
    assert.equal(
        apply(finalDeadline, pass, finalDeadline.bombAt! + 1).state,
        finalDeadline,
    );
    const countdown = { ...room, wordAt: 7_000 };
    assert.equal(apply(countdown, pass).state, countdown);
    assert.equal(
        apply(room, { type: "hint:update", playerId: "a", length: 2 }).state,
        room,
    );
    assert.equal(
        apply(room, { type: "currentInput", playerId: "a", input: "ねこ" })
            .state,
        room,
    );

    assert.deepEqual(
        parseClientEvent("word:success", { ...pass.submission, correct: true }),
        { event: "word:success", data: pass.submission },
    );
});

test("answers are checked in the authorized format and existing unrestricted clients can still pass", () => {
    const typing = active(["multiple_choice"]);
    assert.equal(
        apply(typing, submit({ format: "typing", value: "猫" })).state,
        typing,
    );
    assert.equal(apply(typing, submit({ format: "flashcard" })).state, typing);
    assert.equal(
        apply(typing, submit({ format: "typing", value: "ねこ" })).state.room
            .bombHolder,
        1,
    );

    const selection = active(["typing"]);
    const options = onlineChoiceOptions(items[0], items, "game", "bomb", 4);
    assert.deepEqual(
        options,
        onlineChoiceOptions(
            items[0],
            structuredClone(items),
            "game",
            "bomb",
            4,
        ),
    );
    assert.equal(
        apply(
            selection,
            submit({
                format: "multiple_choice",
                option: options.indexOf("学校"),
            }),
        ).state,
        selection,
    );
    assert.equal(
        apply(
            selection,
            submit({
                format: "multiple_choice",
                option: options.indexOf("猫"),
            }),
        ).state.room.bombHolder,
        1,
    );

    const unrestricted = active([]);
    delete unrestricted.room.disabledFormats;
    assert.equal(
        apply(unrestricted, { type: "word:success", playerId: "a" }).state.room
            .bombHolder,
        1,
    );
    assert.equal(
        parseClientEvent("word:success", { format: "flashcard" }),
        null,
    );
});

test("room loaders share a format projection and default legacy rows to all enabled", () => {
    const row = {
        id: "room",
        title: null,
        user_id: null,
        explanation: null,
        max_players: null,
        game_duration: null,
        created_at: null,
        updated_at: null,
        items,
    };
    assert.deepEqual(roomFromRow(row).disabledFormats, []);
    assert.deepEqual(
        roomFromRow({ ...row, disabled_formats: ["multiple_choice"] })
            .disabledFormats,
        ["multiple_choice"],
    );
});
