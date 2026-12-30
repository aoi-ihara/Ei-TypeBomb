export function confirmationCookie(id: unknown) {
    return typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)
        ? `etb-confirm-${id}`
        : null;
}

export function readConfirmation(value?: string) {
    const match = value?.match(
        /^(recovery|email_change|email|unknown)\.(hash|code)\.([A-Za-z0-9._~-]{1,512})$/,
    );
    if (!match) return null;
    const flow = match[1] as "recovery" | "email_change" | "email" | "unknown";
    if (match[2] === "code") return { flow, code: match[3], hash: null };
    if (flow === "unknown") return null;
    return { flow, hash: match[3], code: null };
}
