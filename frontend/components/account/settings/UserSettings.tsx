"use client";

import Toggle from "@/components/ui/Toggle";
import { useUserSettings } from "@/components/settings/UserSettingsProvider";
import type { UserSettingKey } from "@/lib/user-settings";

type SettingsSection = "audio" | "appearance";

const rows: Record<SettingsSection, { key: UserSettingKey; label: string }[]> = {
    audio: [
        { key: "background_musics", label: "BGM" },
        { key: "sound_effects", label: "効果音" },
        { key: "read_question_aloud", label: "問題文の読み上げ" },
        { key: "read_answer_aloud", label: "回答の読み上げ" },
    ],
    appearance: [
        { key: "custom_cursor", label: "カスタムカーソル" },
    ],
};

export default function UserSettings({ section }: { section: SettingsSection }) {
    const { settings, authStatus, ready, saving, error, setSetting } = useUserSettings();

    if (authStatus !== "signed-in") return null;

    return (
        <div className="flex w-full flex-col gap-4">
            {rows[section].map(({ key, label }) => (
                <div key={key} className="flex w-full items-center justify-between pl-3">
                    <div data-cursor="text">{label}</div>
                    <Toggle
                        checked={settings[key]}
                        onChange={(value) => void setSetting(key, value)}
                        disabled={!ready || saving}
                        ariaLabel={label}
                    />
                </div>
            ))}
            {error && <p role="alert" className="text-sm">{error}</p>}
        </div>
    );
}
