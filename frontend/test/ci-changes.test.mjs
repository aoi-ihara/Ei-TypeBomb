import assert from "node:assert/strict";
import test from "node:test";
import { selectSuites } from "../scripts/ci-changes.mjs";

const selected = (paths, push) => [...selectSuites(paths, push)].sort();
const all = ["browser", "routing", "typecheck", "unit"];

test("documentation-only changes skip all frontend checks", () => {
    assert.deepEqual(selected(["README.md", "docs/guide.md"]), []);
});
test("isolated test changes select only the relevant suite and typecheck", () => {
    assert.deepEqual(selected(["frontend/test/romaji-input.test.mjs"]), [
        "typecheck",
        "unit",
    ]);
    assert.deepEqual(selected(["frontend/test/profile-routing.test.mjs"]), [
        "routing",
        "typecheck",
    ]);
    assert.deepEqual(selected(["frontend/test/browser/card.spec.ts"]), [
        "browser",
        "typecheck",
    ]);
});
test("mixed test changes union suites", () => {
    assert.deepEqual(
        selected([
            "frontend/test/browser/card.spec.ts",
            "frontend/test/room-list.test.mts",
        ]),
        ["browser", "typecheck", "unit"],
    );
});
test("runtime, shared code, unknown paths, and CI changes fail open", () => {
    for (const path of [
        "frontend/app/page.tsx",
        "frontend/components/card.css",
        "frontend/package-lock.json",
        "backend/shared/game.ts",
        "frontend/test/browser/selection-server.mjs",
        "frontend/test/unknown.test.mjs",
        ".github/workflows/frontend-input-tests.yml",
    ]) {
        assert.deepEqual(selected([path]), all);
    }
});
test("main pushes run all checks for any non-documentation change", () => {
    assert.deepEqual(
        selected(["frontend/test/browser/card.spec.ts"], true),
        all,
    );
});
