export const MAX_DISPLAY_NAME_LENGTH = 50;

export function isValidDisplayName(value: unknown): value is string {
    return (
        typeof value === "string" &&
        value.length <= MAX_DISPLAY_NAME_LENGTH &&
        !/[\p{Cc}\p{Cf}]/u.test(value)
    );
}
