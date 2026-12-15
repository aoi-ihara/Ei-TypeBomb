"use client";

import Toggle from "@/components/ui/Toggle";
import { useUserSettings } from "@/components/settings/UserSettingsProvider";

type SettingsSection = "audio" | "appearance";

export default function UserSettings({
    section,
}: {
    section: SettingsSection;
}) {
    const { settings, authStatus, ready, saving, error, setSetting } =
        useUserSettings();

    if (authStatus !== "signed-in") return null;

    const disabled = !ready || saving;

    return (
        <div className="flex w-full flex-col gap-4">
            {section === "audio" ? (
                <>
                    <Toggle
                        label="BGM"
                        checked={settings.background_musics}
                        onChange={(value) =>
                            void setSetting("background_musics", value)
                        }
                        disabled={disabled}
                    />
                    <Toggle
                        label="効果音"
                        checked={settings.sound_effects}
                        onChange={(value) =>
                            void setSetting("sound_effects", value)
                        }
                        disabled={disabled}
                    />
                    <Toggle
                        label="問題文の読み上げ"
                        checked={settings.read_question_aloud}
                        onChange={(value) =>
                            void setSetting("read_question_aloud", value)
                        }
                        disabled={disabled}
                    />
                    <Toggle
                        label="回答の読み上げ"
                        checked={settings.read_answer_aloud}
                        onChange={(value) =>
                            void setSetting("read_answer_aloud", value)
                        }
                        disabled={disabled}
                    />
                </>
            ) : (
                <Toggle
                    label="カスタムカーソル"
                    checked={settings.custom_cursor}
                    onChange={(value) =>
                        void setSetting("custom_cursor", value)
                    }
                    disabled={disabled}
                />
            )}
            {error && (
                <p role="alert" className="text-sm">
                    {error}
                </p>
            )}
        </div>
    );
}
