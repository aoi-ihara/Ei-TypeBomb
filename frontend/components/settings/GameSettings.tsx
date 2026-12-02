"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import MorphDialog from "@/components/ui/MorphDialog";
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

export default function GameSettings({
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
    const [diagnosticStatus, setDiagnosticStatus] = useState<boolean | null>(
        null,
    );
    const [showSettings, setShowSettings] = useState(false);
    const { authStatus } = useUserSettings();
    const showGuestAudioSettings = authStatus === "guest";

    return (
        <div
            className={
                placement === "top-left"
                    ? "fixed left-4 top-4 z-20 w-18"
                    : "w-20 shrink-0"
            }
        >
            <MorphDialog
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
                {showGuestAudioSettings && (
                    <div className="flex w-full items-center justify-between pl-3">
                        <div data-cursor="text">BGM</div>
                        <Toggle
                            checked={backgroundMusic}
                            onChange={onBackgroundMusicChange}
                            disabled={userSettingsDisabled}
                            ariaLabel="BGM"
                        />
                    </div>
                )}
                <div className="flex w-full items-center justify-between pl-3">
                    <div data-cursor="text">効果音</div>
                    <Toggle
                        checked={soundEffects}
                        onChange={onSoundEffectsChange}
                        disabled={userSettingsDisabled}
                        ariaLabel="効果音"
                    />
                </div>
                {showGuestAudioSettings && onReadQuestionChange && readQuestion !== undefined && (
                    <div className="flex w-full items-center justify-between pl-3">
                        <div data-cursor="text">読み上げ（問題）</div>
                        <Toggle
                            checked={readQuestion}
                            onChange={onReadQuestionChange}
                            disabled={userSettingsDisabled}
                            ariaLabel="問題文の読み上げ"
                        />
                    </div>
                )}
                {showGuestAudioSettings && onReadAnswerChange && readAnswer !== undefined && (
                    <div className="flex w-full items-center justify-between pl-3">
                        <div data-cursor="text">読み上げ（解答）</div>
                        <Toggle
                            checked={readAnswer}
                            onChange={onReadAnswerChange}
                            disabled={userSettingsDisabled}
                            ariaLabel="回答の読み上げ"
                        />
                    </div>
                )}
                {userSettingsError && (
                    <p role="alert" className="text-sm">{userSettingsError}</p>
                )}
                {process.env.NEXT_PUBLIC_BETA_ENVIRONMENT === "true" &&
                    getLearningDiagnostic && (
                        <Button
                            className="w-full"
                            onClick={async () => {
                                try {
                                    const json = getLearningDiagnostic();

                                    if (!json) {
                                        setDiagnosticStatus(false);
                                        return;
                                    }

                                    await navigator.clipboard.writeText(json);
                                    setDiagnosticStatus(true);
                                } catch {
                                    setDiagnosticStatus(false);
                                } finally {
                                    setTimeout(() => {
                                        setDiagnosticStatus(null);
                                    }, 3000);
                                }
                            }}
                            iconName={
                                diagnosticStatus
                                    ? "check"
                                    : diagnosticStatus === false
                                      ? "x"
                                      : "clipboardPen"
                            }
                        >
                            出題診断をコピー
                        </Button>
                    )}
                {diagnosticStatus !== null && (
                    <p role="status" className="sr-only">
                        {diagnosticStatus
                            ? "出題診断をコピーしました。"
                            : "コピーできませんでした。ブラウザの権限を確認して再試行してください。"}
                    </p>
                )}
                <Button
                    className="w-full"
                    variant="primary"
                    iconName="check"
                    onClick={() => setShowSettings(false)}
                >
                    完了
                </Button>
            </MorphDialog>
        </div>
    );
}
