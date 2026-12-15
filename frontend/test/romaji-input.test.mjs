import test from "node:test";
import assert from "node:assert/strict";
import {
    advanceKanaInput,
    decodeKanaProgress,
    encodeKanaProgress,
    hasHiragana,
    isJapaneseTypingCharacter,
    kanaCompositionLayout,
    romanSlotCount,
    advanceEditableKanaAt,
    editKanaCell,
    normalizeKanaKey,
    nextKanaCursor,
    shouldIgnoreNonSpaceAtSpace,
    shouldClearForTimedHint,
    shouldIgnoreIncorrectHintKey,
    normalizeHyphenInput,
    normalizeTypingInput,
    displayTypingCharacter,
} from "../lib/romaji-input.mjs";

function type(answer, keys) {
    let progress = { committed: "", composing: "" };
    for (const key of keys) {
        const result = advanceKanaInput(answer, progress, key);
        assert.equal(
            result.accepted,
            true,
            `Rejected "${key}" in "${keys}" for "${answer}" at ${JSON.stringify(progress)}`,
        );
        progress = { committed: result.committed, composing: result.composing };
    }
    return progress;
}

test("common syllables, two-/three-letter romanization", () => {
    assert.deepEqual(type("さ", "sa"), { committed: "さ", composing: "" });
    assert.deepEqual(type("し", "shi"), { committed: "し", composing: "" });
    assert.deepEqual(type("し", "si"), { committed: "し", composing: "" });
    assert.deepEqual(type("ちゃ", "tya"), { committed: "ちゃ", composing: "" });
    assert.deepEqual(type("ちゃ", "cha"), { committed: "ちゃ", composing: "" });
    assert.deepEqual(type("きょう", "kyou"), {
        committed: "きょう",
        composing: "",
    });
});
test("progressive roman boxes keep the current letter active", () => {
    let state = { committed: "", composing: "" };
    assert.equal(romanSlotCount(state.composing), 1);
    let result = advanceKanaInput("ちゃ", state, "t");
    assert.equal(result.composing, "t");
    assert.equal(romanSlotCount(result.composing), 2);
    state = { committed: result.committed, composing: result.composing };
    result = advanceKanaInput("ちゃ", state, "y");
    assert.equal(result.composing, "ty");
    assert.equal(romanSlotCount(result.composing), 3);
    state = { committed: result.committed, composing: result.composing };
    result = advanceKanaInput("ちゃ", state, "a");
    assert.equal(result.committed, "ちゃ");
    assert.equal(romanSlotCount(result.composing), 1);
});
test("ん uses the second n as start of the following n-row kana", () => {
    assert.deepEqual(type("こんにちは", "konnichiha"), {
        committed: "こんにちは",
        composing: "",
    });
    assert.deepEqual(type("かんな", "kanna"), {
        committed: "かんな",
        composing: "",
    });
    assert.deepEqual(type("かんじ", "kanji"), {
        committed: "かんじ",
        composing: "",
    });
    assert.deepEqual(type("かんあ", "kan'a"), {
        committed: "かんあ",
        composing: "",
    });
});
test("っ supports doubled consonants and small-tsu notation", () => {
    assert.deepEqual(type("がっこう", "gakkou"), {
        committed: "がっこう",
        composing: "",
    });
    assert.deepEqual(type("がっこう", "gaxtukou"), {
        committed: "がっこう",
        composing: "",
    });
});
test("mixes kana, English, spaces and hyphens without changing English keys", () => {
    assert.deepEqual(type("さ-a", "sa-a"), {
        committed: "さ-a",
        composing: "",
    });
    assert.deepEqual(type("さ a", "sa a"), {
        committed: "さ a",
        composing: "",
    });
    assert.deepEqual(type("apple", "apple"), {
        committed: "apple",
        composing: "",
    });
    assert.equal(hasHiragana("apple"), false);
    assert.equal(hasHiragana("さ-a"), true);
});
test("ASCII hyphen types Japanese long vowels without rewriting the answer", () => {
    assert.deepEqual(type("ちーたー", "ti-ta-"), {
        committed: "ちーたー",
        composing: "",
    });
    assert.deepEqual(type("らーめん", "ra-menn"), {
        committed: "らーめん",
        composing: "",
    });
    assert.deepEqual(type("あーーい", "a--i"), {
        committed: "あーーい",
        composing: "",
    });
    // A kana answer can contain a literal ASCII hyphen immediately beside ー.
    assert.deepEqual(type("さ-ー", "sa--"), {
        committed: "さ-ー",
        composing: "",
    });
    assert.equal(normalizeHyphenInput("ー", "-"), "ー");
    assert.equal(normalizeHyphenInput("－", "-"), "－");
    assert.equal(normalizeHyphenInput("-", "-"), "-");
});

test("editable kana typing commits long vowels via the physical hyphen key", () => {
    function typeEditable(answer, keys) {
        let cells = Array.from(answer, () => "");
        let cursor = 0;
        let composing = "";
        let last;
        for (const key of keys) {
            last = editKanaCell(answer, cells, cursor, composing, key);
            assert.equal(
                last.accepted,
                true,
                `Rejected ${key} in ${keys} at ${cursor}`,
            );
            cells = last.cells;
            cursor = last.cursor;
            composing = last.composing;
        }
        return { cells, last, composing };
    }
    const cheetah = typeEditable("ちーたー", "ti-ta-");
    assert.deepEqual(cheetah.cells, ["ち", "ー", "た", "ー"]);
    assert.equal(cheetah.last.complete, true);
    assert.equal(cheetah.last.correct, true);
    assert.equal(cheetah.composing, "");
    const mixed = typeEditable("さ-ー", "sa--");
    assert.deepEqual(mixed.cells, ["さ", "-", "ー"]);
    assert.equal(mixed.last.correct, true);
});

test("English ASCII hyphens remain literal, while fullwidth answer hyphens accept -", () => {
    assert.deepEqual(type("well-known", "well-known"), {
        committed: "well-known",
        composing: "",
    });
    assert.deepEqual(type("co－operate", "co-operate"), {
        committed: "co－operate",
        composing: "",
    });
    assert.deepEqual(type("さ－a", "sa-a"), {
        committed: "さ－a",
        composing: "",
    });
    const ascii = editKanaCell("well-known", ["", "", "", "", ""], 4, "", "-");
    assert.equal(ascii.cells[4], "-");
    const fullwidth = editKanaCell("co－operate", ["", "", ""], 2, "", "-");
    assert.equal(fullwidth.cells[2], "－");
    assert.equal(displayTypingCharacter("ー"), "ー");
    assert.equal(isJapaneseTypingCharacter("ー"), true);
    assert.equal(isJapaneseTypingCharacter("ち"), true);
    assert.equal(isJapaneseTypingCharacter("-"), false);
    assert.equal(isJapaneseTypingCharacter("－"), false);
    assert.equal(displayTypingCharacter("－"), "-");
    assert.equal(displayTypingCharacter("-"), "-");
    assert.equal(displayTypingCharacter("ち"), "ち");
});

test("invalid input never alters committed kana or composition", () => {
    const progress = { committed: "", composing: "t" };
    const result = advanceKanaInput("ちゃ", progress, "z");
    assert.equal(result.accepted, false);
    assert.deepEqual(
        { committed: result.committed, composing: result.composing },
        progress,
    );
});
test("wire representation round-trips mid-composition and completed syllables", () => {
    for (const progress of [
        { committed: "", composing: "t" },
        { committed: "", composing: "ty" },
        { committed: "こ", composing: "n" },
        { committed: "こん", composing: "n" },
        { committed: "ちゃ", composing: "" },
    ]) {
        const answer = progress.committed.startsWith("こ")
            ? "こんにちは"
            : "ちゃ";
        assert.deepEqual(
            decodeKanaProgress(answer, encodeKanaProgress(progress)),
            progress,
        );
    }
});

test("ん followed by n-row kana accepts shared or explicit extra n", () => {
    assert.deepEqual(type("だんな", "danna"), {
        committed: "だんな",
        composing: "",
    });
    assert.deepEqual(type("だんな", "dannna"), {
        committed: "だんな",
        composing: "",
    });
    assert.deepEqual(type("こんにちは", "konnnichiha"), {
        committed: "こんにちは",
        composing: "",
    });
    assert.deepEqual(type("かんな", "kan'na"), {
        committed: "かんな",
        composing: "",
    });
});

test("roman boxes expand immediately when the whole syllable is hinted", () => {
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "t", 2), {
        slots: 3,
        hintRoman: "tya",
        occupies: 1,
    });
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "ty", 2), {
        slots: 3,
        hintRoman: "tya",
        occupies: 2,
    });
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "t", 0), {
        slots: 2,
        hintRoman: "",
        occupies: 1,
    });
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "ty", 0), {
        slots: 3,
        hintRoman: "",
        occupies: 2,
    });
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "ch", 2), {
        slots: 3,
        hintRoman: "cha",
        occupies: 2,
    });
});

test("incomplete kana hints do not reveal unseen small kana", () => {
    assert.deepEqual(kanaCompositionLayout("ちゃ", 0, "t", 1), {
        slots: 2,
        hintRoman: "",
        occupies: 1,
    });
    assert.deepEqual(kanaCompositionLayout("きょう", 0, "ky", 2), {
        slots: 3,
        hintRoman: "kyo",
        occupies: 2,
    });
    assert.deepEqual(kanaCompositionLayout("きょう", 2, "u", 3), {
        slots: 2,
        hintRoman: "u",
        occupies: 1,
    });
});

test("incorrect kana stays until the whole answer is attempted", () => {
    const answer = "さくら";
    let cells = ["", "", ""];
    const sa = editKanaCell(answer, cells, 0, "s", "a");
    assert.equal(sa.accepted, true);
    assert.deepEqual(sa.cells, ["さ", "", ""]);
    assert.equal(sa.complete, false);

    // た is wrong for く, but is still a valid kana input.
    const ta = editKanaCell(answer, sa.cells, 1, "t", "a");
    assert.deepEqual(ta.cells, ["さ", "た", ""]);
    assert.equal(ta.complete, false);
    assert.equal(ta.correct, false);
    const ra = editKanaCell(answer, ta.cells, 2, "r", "a");
    assert.deepEqual(ra.cells, ["さ", "た", "ら"]);
    assert.equal(ra.complete, true);
    assert.equal(ra.correct, false);
});

test("clicking or arrowing to an earlier kana allows editing without clearing later letters", () => {
    const answer = "さくら";
    const existing = ["さ", "た", "ら"];
    assert.equal(nextKanaCursor(2, -1, 3), 1);
    assert.equal(nextKanaCursor(1, -1, 3), 0);
    assert.equal(nextKanaCursor(0, -1, 3), 0);
    assert.equal(nextKanaCursor(2, 1, 3), 2);

    const correction = editKanaCell(answer, existing, 1, "k", "u");
    assert.deepEqual(correction.cells, ["さ", "く", "ら"]);
    assert.equal(correction.complete, true);
    assert.equal(correction.correct, true);
});

test("skipping ahead never treats the last box as the end of a word", () => {
    const result = editKanaCell("さくら", ["", "", ""], 2, "r", "a");
    assert.deepEqual(result.cells, ["", "", "ら"]);
    assert.equal(result.complete, false);
    assert.equal(result.correct, false);
});

test("impossible romaji fails immediately; a valid but wrong kana does not", () => {
    for (const [prefix, key] of [
        ["s", "q"],
        ["z", "z"],
        ["t", "z"],
    ]) {
        const failure = editKanaCell("てすと", ["", "", ""], 0, prefix, key);
        assert.equal(failure.accepted, false);
        assert.deepEqual(failure.cells, ["", "", ""]);
    }
    const wrongButValid = editKanaCell("てすと", ["", "", ""], 0, "t", "a");
    assert.equal(wrongButValid.accepted, true);
    assert.deepEqual(wrongButValid.cells, ["た", "", ""]);
    assert.equal(wrongButValid.complete, false);
});

test("editable typing supports kana combinations and n-row carry", () => {
    assert.deepEqual(advanceEditableKanaAt("ちゃ", 0, "ty", "a"), {
        accepted: true,
        emitted: "ちゃ",
        composing: "",
    });
    assert.deepEqual(advanceEditableKanaAt("だんな", 1, "n", "n"), {
        accepted: true,
        emitted: "ん",
        composing: "n",
    });
    assert.deepEqual(advanceEditableKanaAt("だんな", 2, "n", "a"), {
        accepted: true,
        emitted: "な",
        composing: "",
    });
    assert.deepEqual(advanceEditableKanaAt("だんな", 2, "n", "n"), {
        accepted: true,
        emitted: "",
        composing: "n",
    });
    const first = editKanaCell("ちゃ", ["", ""], 0, "ty", "a");
    assert.deepEqual(first.cells, ["ち", "ゃ"]);
    assert.equal(first.correct, true);
});

test("editing a kana + English mixed answer remains position-aware", () => {
    const next = editKanaCell("さ-a", ["さ", "", ""], 1, "", "-");
    assert.deepEqual(next.cells, ["さ", "-", ""]);
    const wrong = editKanaCell("さ-a", next.cells, 2, "", "b");
    assert.deepEqual(wrong.cells, ["さ", "-", "b"]);
    assert.equal(wrong.complete, true);
    assert.equal(wrong.correct, false);
    const corrected = editKanaCell("さ-a", wrong.cells, 2, "", "a");
    assert.equal(corrected.correct, true);
});

test("fa and fi convert as combined kana, including optional fe and fo", () => {
    const examples = [
        ["ふぁ", "fa"],
        ["ふぃ", "fi"],
        ["ふぇ", "fe"],
        ["ふぉ", "fo"],
    ];
    for (const [kana, roman] of examples) {
        assert.deepEqual(type(kana, roman), { committed: kana, composing: "" });

        const first = editKanaCell(
            kana,
            Array.from(kana, () => ""),
            0,
            "",
            "f",
        );
        assert.equal(first.advance, 0);
        assert.equal(first.composing, "f");
        assert.equal(first.complete, false);

        const second = editKanaCell(kana, first.cells, 0, "f", roman[1]);
        assert.deepEqual(second.cells, Array.from(kana));
        assert.equal(second.advance, 2);
        assert.equal(second.correct, true);

        const unhinted = kanaCompositionLayout(kana, 0, "f", 0);
        assert.deepEqual(unhinted, { slots: 2, hintRoman: "", occupies: 1 });
        const hinted = kanaCompositionLayout(kana, 0, "f", 2);
        assert.equal(hinted.hintRoman, roman);
    }
});

test("timed hints clear pre-existing mistakes, including incorrect kana", () => {
    assert.equal(shouldClearForTimedHint("cat", ["c", "x", ""], 1), false);
    assert.equal(shouldClearForTimedHint("cat", ["c", "x", ""], 2), true);
    assert.equal(shouldClearForTimedHint("さくら", ["さ", "た", ""], 1), false);
    assert.equal(shouldClearForTimedHint("さくら", ["さ", "た", ""], 2), true);
    assert.equal(shouldClearForTimedHint("さくら", ["さ", "た", ""], 3), true);
    assert.equal(shouldClearForTimedHint("ふぁ", ["ふ", ""], 2), false);
    assert.equal(
        shouldClearForTimedHint("てすと", ["", "", ""], 1, 0, "s"),
        true,
    );
    assert.equal(
        shouldClearForTimedHint("てすと", ["", "", ""], 1, 0, "t"),
        false,
    );
    assert.equal(shouldClearForTimedHint("ちゃ", ["", ""], 2, 0, "ch"), false);
    // A pending key outside the newly hinted prefix must not be cleared.
    assert.equal(
        shouldClearForTimedHint("さくら", ["さ", "", ""], 1, 1, "t"),
        false,
    );
});

test("hinted Latin cells ignore wrong keys but accept spaces and literal hyphens", () => {
    assert.equal(shouldIgnoreIncorrectHintKey("cat", 0, "", "x", 1), true);
    assert.equal(shouldIgnoreIncorrectHintKey("cat", 0, "", "c", 1), false);
    assert.equal(shouldIgnoreIncorrectHintKey("cat", 1, "", "x", 1), false);
    assert.equal(shouldIgnoreIncorrectHintKey("co－", 2, "", "-", 3), false);
    assert.equal(shouldIgnoreIncorrectHintKey("co－", 2, "", "x", 3), true);
    assert.equal(
        shouldIgnoreIncorrectHintKey("ice cream", 3, "", " ", 4),
        false,
    );
});

test("hinted kana accepts every valid romanization and ignores wrong keys", () => {
    function typeWithHint(answer, keys) {
        let cells = Array.from(answer, () => "");
        let cursor = 0;
        let composing = "";
        let ignored = 0;
        for (const key of keys) {
            if (
                shouldIgnoreIncorrectHintKey(
                    answer,
                    cursor,
                    composing,
                    key,
                    answer.length,
                )
            ) {
                ignored++;
                continue;
            }
            const result = editKanaCell(answer, cells, cursor, composing, key);
            assert.equal(result.accepted, true, `Rejected ${key} in ${keys}`);
            cells = result.cells;
            cursor = result.cursor;
            composing = result.composing;
        }
        return { cells, composing, ignored };
    }

    assert.deepEqual(typeWithHint("し", "si").cells, ["し"]);
    assert.deepEqual(typeWithHint("し", "shi").cells, ["し"]);
    assert.deepEqual(typeWithHint("ちゃ", "tya").cells, ["ち", "ゃ"]);
    assert.deepEqual(typeWithHint("ちゃ", "cha").cells, ["ち", "ゃ"]);
    assert.deepEqual(typeWithHint("だんな", "danna").cells, ["だ", "ん", "な"]);
    assert.deepEqual(typeWithHint("だんな", "dannna").cells, [
        "だ",
        "ん",
        "な",
    ]);
    assert.deepEqual(typeWithHint("がっこう", "gakkou").cells, [
        "が",
        "っ",
        "こ",
        "う",
    ]);
    assert.deepEqual(typeWithHint("ちーたー", "ti-ta-").cells, [
        "ち",
        "ー",
        "た",
        "ー",
    ]);

    const withMistakes = typeWithHint("ちゃ", "tzya");
    assert.deepEqual(withMistakes.cells, ["ち", "ゃ"]);
    assert.equal(withMistakes.ignored, 1);
    assert.equal(shouldIgnoreIncorrectHintKey("ちゃ", 0, "", "z", 2), true);
    assert.equal(shouldIgnoreIncorrectHintKey("さくら", 0, "", "t", 0), false);
});

test("input in a blank unhinted kana slot remains editable through completion", () => {
    const answer = "ふぁく";
    const started = editKanaCell(answer, ["", "", ""], 0, "", "f");
    assert.equal(started.advance, 0);
    assert.equal(started.complete, false);
    assert.equal(shouldClearForTimedHint(answer, started.cells, 0), false);
    const composed = editKanaCell(
        answer,
        started.cells,
        0,
        started.composing,
        "a",
    );
    assert.deepEqual(composed.cells, ["ふ", "ぁ", ""]);
    assert.equal(composed.complete, false);
    assert.equal(shouldClearForTimedHint(answer, composed.cells, 0), false);
    const finished = editKanaCell(answer, composed.cells, 2, "k", "u");
    assert.deepEqual(finished.cells, ["ふ", "ぁ", "く"]);
    assert.equal(finished.correct, true);
});

test("てすと -> たちつ: first two wrong kana are held; third ends the failed attempt", () => {
    const answer = "てすと";
    let cells = ["", "", ""];
    const steps = [
        ["t", "a", ["た", "", ""]],
        ["ch", "i", ["た", "ち", ""]],
        ["ts", "u", ["た", "ち", "つ"]],
    ];
    for (const [prefix, vowel, expected] of steps) {
        const position = cells.findIndex((letter) => letter === "");
        const next = editKanaCell(answer, cells, position, prefix, vowel);
        assert.equal(next.accepted, true);
        assert.deepEqual(next.cells, expected);
        assert.equal(next.complete, position === 2);
        assert.equal(next.correct, false);
        cells = next.cells;
    }
    // The UI resets to an empty array and index 0 on the final incorrect kana.
    assert.deepEqual(
        Array.from(answer, () => ""),
        ["", "", ""],
    );
});

test("valid complete sequences preserve input until the last kana even without hints", () => {
    let cells = ["", "", ""];
    for (const [position, consonant, vowel, expected] of [
        [0, "t", "a", ["た", "", ""]],
        [1, "ch", "i", ["た", "ち", ""]],
        [2, "ts", "u", ["た", "ち", "つ"]],
    ]) {
        const result = editKanaCell(
            "てすと",
            cells,
            position,
            consonant,
            vowel,
        );
        assert.equal(result.accepted, true);
        assert.deepEqual(result.cells, expected);
        cells = result.cells;
    }
});

test("space-only cells ignore any non-space key without counting a miss", () => {
    for (const answer of ["ice cream", "あ い", "a さ"]) {
        const slot = answer.indexOf(" ");
        for (const key of ["a", "k", "z", ".", "1", "あ"]) {
            assert.equal(shouldIgnoreNonSpaceAtSpace(answer, slot, key), true);
        }
        assert.equal(shouldIgnoreNonSpaceAtSpace(answer, slot, " "), false);
        assert.equal(shouldIgnoreNonSpaceAtSpace(answer, 0, "a"), false);
    }
    const before = ["あ", "", ""];
    // The input handler exits before calling the parser on an ignored key.
    assert.deepEqual(before, ["あ", "", ""]);
    const accepted = editKanaCell("あ い", before, 1, "", " ");
    assert.equal(accepted.accepted, true);
    assert.deepEqual(accepted.cells, ["あ", " ", ""]);
});

test("Latin input commits the answer's original case in both directions", () => {
    for (const [answer, keys] of [
        ["Apple", "apple"],
        ["apple", "APPLE"],
        ["iPhone", "IPHONE"],
        ["GitHub", "gItHuB"],
        ["ABC 123", "abc 123"],
    ]) {
        const entered = Array.from(keys, (key, index) =>
            normalizeTypingInput(answer[index], key),
        ).join("");
        assert.equal(entered, answer);
        assert.deepEqual(type(answer, keys), {
            committed: answer,
            composing: "",
        });
    }
    assert.equal(normalizeTypingInput("a", "X"), "X");
    assert.equal(normalizeTypingInput("A", "x"), "x");
    assert.equal(normalizeTypingInput("a", "Ａ"), "Ａ");
    assert.equal(normalizeTypingInput("a", ""), "");
    assert.equal(normalizeTypingInput(undefined, "A"), "A");
    assert.equal(normalizeTypingInput("ー", "-"), "ー");
    assert.equal(normalizeTypingInput(" ", "A"), "A");
    assert.equal(normalizeTypingInput("1", "2"), "2");
});

test("case normalization also applies to editable mixed kana answers and hints", () => {
    const answer = "さ-Apple";
    let cells = ["さ", "-", "", "", "", "", ""];
    let cursor = 2;
    let result;
    for (const key of "aPPLE") {
        result = editKanaCell(answer, cells, cursor, "", key);
        assert.equal(result.accepted, true);
        cells = result.cells;
        cursor = result.cursor;
    }
    assert.equal(cells.join(""), answer);
    assert.equal(result.correct, true);
    assert.deepEqual(type("Aさb", "aSAB"), {
        committed: "Aさb",
        composing: "",
    });
    assert.equal(shouldIgnoreIncorrectHintKey("Apple", 0, "", "a", 1), false);
    assert.equal(shouldIgnoreIncorrectHintKey("apple", 0, "", "A", 1), false);
    assert.equal(shouldIgnoreIncorrectHintKey("Apple", 0, "", "x", 1), true);
    const wrong = editKanaCell("さa", ["さ", ""], 1, "", "X");
    assert.equal(wrong.cells[1], "X");
    assert.equal(wrong.correct, false);
});

test("spectators canonicalize an older client's Latin prefix without consuming pending romaji", () => {
    assert.deepEqual(decodeKanaProgress("Apple", "aPP"), {
        committed: "App",
        composing: "",
    });
    assert.deepEqual(decodeKanaProgress("apple", "APP"), {
        committed: "app",
        composing: "",
    });
    assert.deepEqual(decodeKanaProgress("Aちゃ", "at"), {
        committed: "A",
        composing: "t",
    });
    assert.deepEqual(decodeKanaProgress("aちゃ", "AT"), {
        committed: "a",
        composing: "T",
    });
    assert.deepEqual(decodeKanaProgress("aちゃ", "x"), {
        committed: "",
        composing: "x",
    });
});

test("thi and the support combined kana in normal and editable input", () => {
    for (const [kana, roman] of [
        ["てぃ", "thi"],
        ["てぇ", "the"],
    ]) {
        assert.deepEqual(type(kana, roman), { committed: kana, composing: "" });
        let cells = ["", ""];
        let composing = "";
        for (const key of roman) {
            assert.equal(
                shouldIgnoreIncorrectHintKey(kana, 0, composing, key, 2),
                false,
            );
            const result = editKanaCell(kana, cells, 0, composing, key);
            assert.equal(result.accepted, true);
            cells = result.cells;
            composing = result.composing;
        }
        assert.deepEqual(cells, Array.from(kana));
        assert.equal(composing, "");
        assert.equal(kanaCompositionLayout(kana, 0, "th", 2).hintRoman, roman);
    }
    assert.deepEqual(type("て", "te"), { committed: "て", composing: "" });
    assert.deepEqual(type("ち", "ti"), { committed: "ち", composing: "" });
});

test("roman and IME input advance the same reading across event boundaries", () => {
    for (const events of [
        ["k", "a", "n", "n", "i"],
        ["kanni"],
        ["ka", "ＮＮ", "i"],
        ["かんに"],
    ]) {
        let cells = ["", "", ""],
            cursor = 0,
            composing = "";
        for (const event of events) {
            for (const char of event) {
                const key = normalizeKanaKey(char, "かんに"[cursor]);
                assert.equal(
                    shouldIgnoreIncorrectHintKey(
                        "かんに",
                        cursor,
                        composing,
                        key,
                        3,
                    ),
                    false,
                );
                const edit = editKanaCell(
                    "かんに",
                    cells,
                    cursor,
                    composing,
                    key,
                );
                assert.equal(edit.accepted, true);
                ({ cells, cursor, composing } = edit);
            }
        }
        assert.equal(cells.join(""), "かんに");
        assert.equal(composing, "");
    }
    assert.deepEqual(decodeKanaProgress("ほんと", "ほnn"), {
        committed: "ほん",
        composing: "",
    });
    assert.deepEqual(decodeKanaProgress("きょう", "kyo"), {
        committed: "きょ",
        composing: "",
    });
    assert.deepEqual(decodeKanaProgress("Ann", "Ann"), {
        committed: "Ann",
        composing: "",
    });
});
