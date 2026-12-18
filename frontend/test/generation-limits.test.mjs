import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as limits from "../lib/AI/generation-limits.mjs";

function loadAction() {
    const calls = [];
    const exports = {};
    const source = ts.transpileModule(
        readFileSync(new URL("../lib/AI/actions.ts", import.meta.url), "utf8"),
        { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText;
    vm.runInNewContext(source, {
        exports,
        console: { time() {}, timeEnd() {}, error() {} },
        require(id) {
            if (id === "@/lib/server-console") return { serverError() {} };
            if (id === "./generation-limits.mjs") return limits;
            if (id === "./generateWords") {
                return {
                    async generateWords(theme) {
                        calls.push(theme);
                        return [{ jp: "問題", en: "回答" }];
                    },
                };
            }
            if (id === "./usage") {
                return {
                    async consumeGeminiGeneration() {
                        calls.push("consume");
                    },
                    GenerationUsageError: class extends Error {},
                };
            }
            throw new Error(id);
        },
    });
    return { generate: exports.generateWordsAction, calls };
}

test("generation accepts up to 512 UTF-16 code units", async () => {
    assert.equal(limits.MAX_GENERATION_THEME_LENGTH, 512);
    for (const theme of [
        "a",
        "あ".repeat(511),
        "あ".repeat(512),
        "😀".repeat(256),
    ]) {
        const { generate, calls } = loadAction();
        assert.equal(limits.validateGenerationTheme(theme), null);
        assert.ok("words" in (await generate(theme)));
        assert.deepEqual(calls, ["consume", theme]);
    }
});

test("invalid themes do not consume quota or call the model", async () => {
    for (const theme of ["", "  ", null, "あ".repeat(513), "😀".repeat(257)]) {
        const { generate, calls } = loadAction();
        const expected = limits.validateGenerationTheme(theme);
        assert.ok(expected);
        assert.equal((await generate(theme)).error, expected);
        assert.deepEqual(calls, []);
    }
});
