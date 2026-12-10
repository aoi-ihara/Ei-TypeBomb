import posthog from "posthog-js";

/**
 * The "ETB App Feedback" survey is an API (headless) survey in PostHog, so the
 * app renders the question and captures the survey events itself.
 * Keep these values in sync with the survey definition in PostHog.
 */
export const feedbackSurvey = {
    id: "01a25e89-f5e8-0000-28ba-e3a83124cb98",
    currentIteration: null as number | null,
    questions: [
        {
            id: "7129090b-97d9-4b3f-92f1-b55cd93f56e9",
            question: "What can we do to improve our product?",
        },
    ],
} as const;

export const feedbackQuestionId = feedbackSurvey.questions[0].id;

export function createFeedbackSubmissionId() {
    return crypto.randomUUID();
}

export function captureFeedbackSurveyShown() {
    posthog.capture("survey shown", {
        $survey_id: feedbackSurvey.id,
        $survey_iteration: feedbackSurvey.currentIteration,
    });
}

export function captureFeedbackSurveySent(
    feedback: string,
    submissionId: string,
) {
    return posthog.capture("survey sent", {
        $survey_id: feedbackSurvey.id,
        $survey_iteration: feedbackSurvey.currentIteration,
        $survey_submission_id: submissionId,
        $survey_completed: true,
        $survey_questions: feedbackSurvey.questions.map(({ id, question }) => ({
            id,
            question,
        })),
        [`$survey_response_${feedbackQuestionId}`]: feedback,
    });
}

export function captureFeedbackSurveyDismissed() {
    posthog.capture("survey dismissed", {
        $survey_id: feedbackSurvey.id,
        $survey_iteration: feedbackSurvey.currentIteration,
    });
}
