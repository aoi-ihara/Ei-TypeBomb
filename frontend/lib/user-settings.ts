export const DEFAULT_USER_SETTINGS = {
    background_musics: false,
    sound_effects: true,
    custom_cursor: true,
    read_question_aloud: true,
    read_answer_aloud: true,
};

export type UserSettings = typeof DEFAULT_USER_SETTINGS;
export type UserSettingKey = keyof UserSettings;

export const USER_SETTINGS_TABLE = "settings";
export const USER_SETTINGS_COLUMNS =
    "background_musics,sound_effects,custom_cursor,read_question_aloud,read_answer_aloud";

export function resolveUserSettings(
    value: Partial<UserSettings> | null,
): UserSettings {
    return {
        background_musics:
            value?.background_musics ?? DEFAULT_USER_SETTINGS.background_musics,
        sound_effects:
            value?.sound_effects ?? DEFAULT_USER_SETTINGS.sound_effects,
        custom_cursor:
            value?.custom_cursor ?? DEFAULT_USER_SETTINGS.custom_cursor,
        read_question_aloud:
            value?.read_question_aloud ??
            DEFAULT_USER_SETTINGS.read_question_aloud,
        read_answer_aloud:
            value?.read_answer_aloud ?? DEFAULT_USER_SETTINGS.read_answer_aloud,
    };
}

// Both the native cursor and custom overlay follow the same input policy.
export function isCustomCursorActive(
    enabled: boolean,
    pointerType: string,
): boolean {
    return enabled && pointerType === "mouse";
}
