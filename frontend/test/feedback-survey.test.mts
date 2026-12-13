import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import type { CaptureResult } from "posthog-js";

type CaptureCall = [string, Record<string, unknown>];

type FeedbackSurveyModule = {
    feedbackSurvey: {
        id: string;
        questions: Array<{ id: string; question: string }>;
    };
    feedbackQuestionId: string;
    createFeedbackSubmissionId: () => string;
    captureFeedbackSurveyShown: () => void;
    captureFeedbackSurveySent: (
        feedback: string,
        submissionId: string,
    ) => CaptureResult | undefined;
    captureFeedbackSurveyDismissed: () => void;
};

function load(captureResult?: CaptureResult) {
    const calls: CaptureCall[] = [];
    const client = {
        capture(event: string, properties: Record<string, unknown>) {
            calls.push([event, properties]);
            return captureResult;
        },
    };
    const exports = {} as FeedbackSurveyModule;
    const source = ts.transpileModule(
        readFileSync(
            new URL("../lib/analytics/feedback-survey.ts", import.meta.url),
            "utf8",
        ),
        {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                esModuleInterop: true,
            },
        },
    ).outputText;
    vm.runInNewContext(source, {
        exports,
        crypto: { randomUUID: () => "submission-1" },
        require(id: string) {
            if (id === "posthog-js")
                return { __esModule: true, default: client };
            throw Error(id);
        },
    });
    return { survey: exports, calls };
}

test("feedback survey metadata matches the PostHog definition", () => {
    const { survey } = load();
    assert.equal(
        survey.feedbackSurvey.id,
        "01a25e89-f5e8-0000-28ba-e3a83124cb98",
    );
    assert.equal(
        survey.feedbackSurvey.questions[0].id,
        "7129090b-97d9-4b3f-92f1-b55cd93f56e9",
    );
    assert.equal(
        survey.feedbackQuestionId,
        "7129090b-97d9-4b3f-92f1-b55cd93f56e9",
    );
    assert.equal(survey.createFeedbackSubmissionId(), "submission-1");
});

test("showing and dismissing the form sends the survey lifecycle events", () => {
    const { survey, calls } = load();
    survey.captureFeedbackSurveyShown();
    survey.captureFeedbackSurveyDismissed();

    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
        [
            "survey shown",
            {
                $survey_id: "01a25e89-f5e8-0000-28ba-e3a83124cb98",
                $survey_iteration: null,
            },
        ],
        [
            "survey dismissed",
            {
                $survey_id: "01a25e89-f5e8-0000-28ba-e3a83124cb98",
                $survey_iteration: null,
            },
        ],
    ]);
});

test("sending feedback records one completed response keyed by question id", () => {
    const accepted = { uuid: "event-1", event: "survey sent", properties: {} };
    const { survey, calls } = load(accepted);
    const result = survey.captureFeedbackSurveySent(
        "  Improve the editor  ",
        "submission-1",
    );

    assert.equal(result, accepted);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "survey sent");
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), {
        $survey_id: "01a25e89-f5e8-0000-28ba-e3a83124cb98",
        $survey_iteration: null,
        $survey_submission_id: "submission-1",
        $survey_completed: true,
        $survey_questions: [
            {
                id: "7129090b-97d9-4b3f-92f1-b55cd93f56e9",
                question: "What can we do to improve our product?",
            },
        ],
        "$survey_response_7129090b-97d9-4b3f-92f1-b55cd93f56e9":
            "  Improve the editor  ",
    });
});

test("sending feedback propagates a local capture rejection", () => {
    const { survey, calls } = load();
    assert.equal(
        survey.captureFeedbackSurveySent("Improve the editor", "submission-1"),
        undefined,
    );
    assert.equal(calls.length, 1);
});
