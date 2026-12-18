"use client";

import { useState } from "react";
import LearningDiagnosticCopy from "@/components/game/offline/LearningDiagnosticCopy";
import Button from "@/components/ui/Button";
import Dialog from "@/components/ui/Dialog";
import Toggle from "@/components/ui/Toggle";
import { useUserSettings } from "@/components/settings/UserSettingsProvider";

type Props = {
    backgroundMusic: boolean;
    soundEffects: boolean;
    readQuestion?: boolean;
    readAnswer?: boolean;
    onReadQuestionChange?: (value: boolean) => void;
    onReadAnswerChange?: (value: boolean) => void;
    onBackgroundMusicChange: (value: boolean) => void;
    onSoundEffectsChange: (value: boolean) => void;
    getLearningDiagnostic?: () => string | null;
    placement?: "inline" | "top-left";
    userSettingsDisabled?: boolean;
    userSettingsError?: string | null;
};

export default function GameSettings(props: Readonly<Props>) {
    const { authStatus } = useUserSettings();
    if (authStatus !== "guest") return null;

    return <GuestGameSettings {...props} />;
}

function GuestGameSettings({
    backgroundMusic,
    soundEffects,
    readQuestion,
    readAnswer,
    onReadQuestionChange,
    onReadAnswerChange,
    onBackgroundMusicChange,
    onSoundEffectsChange,
    placement = "inline",
    getLearningDiagnostic,
    userSettingsDisabled = false,
    userSettingsError,
}: Readonly<Props>) {
    const [showSettings, setShowSettings] = useState(false);

    return (
        <div
            className={
                placement === "top-left"
                    ? "fixed left-4 top-4 z-20 w-18"
                    : "w-20 shrink-0"
            }
        >
            <Dialog
                button={
                    <Button
                        onClick={() => setShowSettings(!showSettings)}
                        padding="small"
                        iconName="settings"
                        className="w-full"
                    >
                        設定
                    </Button>
                }
                title="設定"
                alignment="vertical"
                open={showSettings}
                onClose={() => setShowSettings(false)}
            >
                <Toggle
                    label="BGM"
                    checked={backgroundMusic}
                    onChange={onBackgroundMusicChange}
                    disabled={userSettingsDisabled}
                    ariaLabel="BGM"
                />
                <Toggle
                    label="効果音"
                    checked={soundEffects}
                    onChange={onSoundEffectsChange}
                    disabled={userSettingsDisabled}
                    ariaLabel="効果音"
                />
                {onReadQuestionChange && readQuestion !== undefined && (
                    <Toggle
                        label="読み上げ（問題）"
                        checked={readQuestion}
                        onChange={onReadQuestionChange}
                        disabled={userSettingsDisabled}
                        ariaLabel="問題文の読み上げ"
                    />
                )}
                {onReadAnswerChange && readAnswer !== undefined && (
                    <Toggle
                        label="読み上げ（解答）"
                        checked={readAnswer}
                        onChange={onReadAnswerChange}
                        disabled={userSettingsDisabled}
                        ariaLabel="回答の読み上げ"
                    />
                )}
                {userSettingsError && (
                    <p role="alert" className="text-sm">
                        {userSettingsError}
                    </p>
                )}
                {process.env.NEXT_PUBLIC_BETA_ENVIRONMENT === "true" &&
                    getLearningDiagnostic && (
                        <LearningDiagnosticCopy
                            getDiagnostic={getLearningDiagnostic}
                            iconOnly={false}
                        />
                    )}
                <Button
                    className="w-full"
                    variant="primary"
                    iconName="check"
                    onClick={() => setShowSettings(false)}
                >
                    完了
                </Button>
            </Dialog>
        </div>
    );
}
