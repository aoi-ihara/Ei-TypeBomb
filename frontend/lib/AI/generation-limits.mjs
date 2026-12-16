export const MAX_GENERATION_THEME_LENGTH = 512;

export function validateGenerationTheme(theme) {
    if (typeof theme !== "string" || !theme.trim()) {
        return "テーマを入力してください。";
    }

    if (theme.length > MAX_GENERATION_THEME_LENGTH) {
        return `テーマは${MAX_GENERATION_THEME_LENGTH}文字以内で入力してください。`;
    }

    return null;
}
