export const SIGNUP_CONFIRM_PATH = "/sign-up/confirm";
export const SIGNUP_CONFIRM_COOKIE = "etb-signup-confirm";
export const SIGNUP_CONFIRM_MAX_AGE = 15 * 60;

export function readSignupCredential(
    value?: string,
): { kind: "hash" | "code"; value: string } | null {
    const match = value?.match(/^(hash|code)\.([A-Za-z0-9._~-]{1,512})$/);
    if (!match) return null;
    return { kind: match[1] === "hash" ? "hash" : "code", value: match[2] };
}
