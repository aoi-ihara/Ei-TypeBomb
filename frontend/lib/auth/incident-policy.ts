// Auth API client errors (invalid credentials, expired sessions, rate limits)
// are expected. Transport errors and upstream/internal failures are not.
export function isUnexpectedAuthFailure(error: unknown): boolean {
    if (!error || typeof error !== "object") return true;
    const value = error as { name?: string; code?: string; status?: number };
    if (value.name === "AuthSessionMissingError") return false;
    if (
        value.status === 429 ||
        (typeof value.code === "string" && value.code.startsWith("over_"))
    )
        return false;
    if (value.status !== undefined && value.status >= 500) return true;
    if (value.status === 0 || value.status === 408) return true;
    return (
        [
            "AuthRetryableFetchError",
            "AuthUnknownError",
            "AuthInvalidTokenResponseError",
            "TypeError",
            "TimeoutError",
        ].includes(value.name ?? "") ||
        [
            "unexpected_failure",
            "request_timeout",
            "hook_timeout",
            "hook_timeout_after_retry",
            "hook_payload_invalid_content_type",
            "hook_payload_over_size_limit",
        ].includes(value.code ?? "")
    );
}
