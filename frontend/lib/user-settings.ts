export const DEFAULT_USER_SETTINGS = {
    sound_effects: true,
    custom_cursor: true,
    read_question_aloud: false,
    read_answer_aloud: false,
};

export type UserSettings = typeof DEFAULT_USER_SETTINGS;
export type UserSettingKey = keyof UserSettings;

export const USER_SETTINGS_TABLE = "ei_typebomb_settings";
export const USER_SETTINGS_COLUMNS =
    "sound_effects,custom_cursor,read_question_aloud,read_answer_aloud";

export function resolveUserSettings(value: Partial<UserSettings> | null): UserSettings {
    return {
        sound_effects: value?.sound_effects ?? DEFAULT_USER_SETTINGS.sound_effects,
        custom_cursor: value?.custom_cursor ?? DEFAULT_USER_SETTINGS.custom_cursor,
        read_question_aloud: value?.read_question_aloud ?? DEFAULT_USER_SETTINGS.read_question_aloud,
        read_answer_aloud: value?.read_answer_aloud ?? DEFAULT_USER_SETTINGS.read_answer_aloud,
    };
}
