"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Shell from "@/components/layout/Shell";
import { validateDisplayName, validateUsername } from "@/lib/auth/validator";
import { completeProfile } from "@/lib/profile/setup";
import { createNewRoom } from "@/lib/room/create";
import { ROOM_PROFILE_SETUP_PATH } from "@/lib/profile/setup-path";
import { startNavigationProgress } from "@/lib/navigation-progress";

export default function ProfileSetupForm({ createRoom, hasProfile }: { createRoom: boolean; hasProfile: boolean }) {
    const router = useRouter();
    const [displayName, setDisplayName] = useState("");
    const [username, setUsername] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const lock = useRef(false);

    return (
        <Shell title="プロフィール設定">
            <form
                className="flex w-full flex-col gap-4 items-center"
                onSubmit={async (event) => {
                    event.preventDefault();
                    if (lock.current) return;
                    const validation = hasProfile ? null : validateDisplayName(displayName) ?? validateUsername(username);
                    if (validation) {
                        setError(validation);
                        return;
                    }
                    lock.current = true;
                    setBusy(true);
                    setError("");
                    try {
                        const result = hasProfile ? null : await completeProfile(username, displayName);
                        if (result) {
                            setError(result);
                            return;
                        }
                        let destination = "/mine";
                        if (createRoom) {
                            const editor = await createNewRoom();
                            if (!editor || editor === ROOM_PROFILE_SETUP_PATH) {
                                setError("ルームを作成できませんでした。もう一度お試しください。");
                                return;
                            }
                            destination = editor;
                        }
                        startNavigationProgress();
                        router.replace(destination);
                    } catch {
                        setError("通信に失敗しました。再度お試しください。");
                    } finally {
                        lock.current = false;
                        setBusy(false);
                    }
                }}
            >
                {!hasProfile && <>
                <Input
                    label="表示名"
                    value={displayName}
                    autoComplete="nickname"
                    disabled={busy}
                    onChange={(e) => setDisplayName(e.target.value)}
                />
                <Input
                    label="ユーザー名"
                    value={username}
                    autoComplete="username"
                    font="mono"
                    disabled={busy}
                    onChange={(e) => setUsername(e.target.value)}
                />
                </>}
                {error && <p data-cursor="text" role="alert" className="text-red-500">{error}</p>}
                <Button type="submit" className="w-full" variant="primary" iconName="arrowRight" loading={busy} disabled={busy}>
                    続ける
                </Button>
            </form>
        </Shell>
    );
}
