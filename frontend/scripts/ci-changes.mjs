import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const suites = ["typecheck", "unit", "routing", "browser"];
const unitFiles = new Set([
    "romaji-input.test.mjs",
    "import-words.test.mjs",
    "bot-typing.test.mjs",
    "room-update-security.test.cjs",
    "editor-rebase.test.mts",
    "partial-update.test.mts",
    "room-readings.test.mts",
    "public-room-cache.test.cjs",
    "room-data-cache.test.cjs",
    "room-delete-security.test.cjs",
    "room-play-tracking.test.cjs",
    "proxy.test.cjs",
    "public-feed-isr.test.cjs",
    "room-list.test.mts",
    "room-search.test.mts",
    "room-mastery.test.mts",
    "user-settings.test.mts",
    "account-auth.test.cjs",
    "auth-confirm.test.cjs",
    "posthog-identity.test.cjs",
    "profile-setup.test.cjs",
    "display-name.test.mts",
    "posthog-pageview.test.mts",
    "feedback-survey.test.mts",
]);

export function selectSuites(paths, isPush = false) {
    const selected = new Set();
    for (const path of paths) {
        if (
            path === "README.md" ||
            path === "LICENSE" ||
            path.startsWith("docs/")
        )
            continue;
        // Only isolated test sources can skip unrelated suites. Runtime code,
        // shared modules, test helpers, fixtures and CI changes run everything.
        const file = path.match(/^frontend\/test\/([^/]+)$/)?.[1];
        if (!isPush && file && unitFiles.has(file)) {
            selected.add("unit");
            selected.add("typecheck");
        } else if (!isPush && file === "profile-routing.test.mjs") {
            selected.add("routing");
            selected.add("typecheck");
        } else if (
            !isPush &&
            /^frontend\/test\/browser\/[^/]+\.spec\.ts$/.test(path)
        ) {
            selected.add("browser");
            selected.add("typecheck");
        } else {
            return new Set(suites);
        }
    }
    return selected;
}

if (process.argv[2] === "--ci") {
    let selected;
    try {
        const base = process.env.CI_BASE_SHA;
        if (!/^[a-f0-9]{40}$/.test(base ?? ""))
            throw new Error("missing base SHA");
        const paths = execFileSync(
            "git",
            ["diff", "--no-renames", "--name-only", "-z", base, "HEAD"],
            {
                encoding: "utf8",
                maxBuffer: 16 * 1024 * 1024,
            },
        )
            .split("\0")
            .filter(Boolean);
        selected = selectSuites(
            paths,
            process.env.GITHUB_EVENT_NAME === "push",
        );
    } catch (error) {
        console.warn(
            "Unable to classify changes; running all frontend checks:",
            error.message,
        );
        selected = new Set(suites);
    }
    const lines = suites.map((suite) => `${suite}=${selected.has(suite)}`);
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
    if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(
            process.env.GITHUB_STEP_SUMMARY,
            "### Frontend check selection\n" +
                suites
                    .map(
                        (suite) =>
                            `- ${suite}: ${selected.has(suite) ? "run" : "skip"}`,
                    )
                    .join("\n") +
                "\n",
        );
    }
}
