"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { Turnstile } from "@marsidev/react-turnstile";
import { submitAccountForm } from "@/lib/auth/account";
import { getSignInReturnPath } from "@/lib/auth/return-path";
import { notifyViewerAuthChanged } from "@/lib/auth/viewer-change";
import Shell from "@/components/layout/Shell";
import { useActionNavigation } from "@/components/layout/Navigation";

type Mode =
    "sign-in" | "sign-up" | "recovery" | "password-link" | "email" | "password";

const checkEmailPath = {
    "sign-up": "/sign-up/check-email",
    email: "/account/security/email/check-email",
    recovery: "/sign-in/reset-password/check-email",
    "password-link": "/account/security/password/check-email",
} as const;

export default function AuthForm({ mode }: { mode: Mode }) {
    const navigate = useActionNavigation();
    const signup = mode === "sign-up";
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [passwordUpdated, setPasswordUpdated] = useState(false);
    const [acceptedTerms, setAcceptedTerms] = useState(false);
    const [token, setToken] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const lock = useRef(false);
    const captcha =
        useRef<import("@marsidev/react-turnstile").TurnstileInstance>(null);
    const needsCaptcha = [
        "sign-in",
        "sign-up",
        "recovery",
        "password-link",
    ].includes(mode);
    const needsPassword = ["sign-in", "sign-up", "password"].includes(mode);

    if (passwordUpdated)
        return (
            <p role="status" data-cursor="text">
                パスワードを変更しました。
            </p>
        );

    const form = (
        <>
            <form
                className="w-full button-group-col items-center"
                onSubmit={async (event) => {
                    event.preventDefault();
                    if (lock.current || (signup && !acceptedTerms)) return;
                    setError("");
                    if (
                        mode !== "sign-in" &&
                        needsPassword &&
                        password !== confirmation
                    ) {
                        setError("入力内容が不正確です。");
                        return;
                    }
                    lock.current = true;
                    setBusy(true);
                    try {
                        const returnTo =
                            mode === "sign-in"
                                ? getSignInReturnPath(window.location.search)
                                : "/mine";
                        const result = await submitAccountForm(
                            mode,
                            email,
                            password,
                            token,
                            acceptedTerms,
                        );
                        if (result) setError(result);
                        else if (mode === "sign-in") {
                            notifyViewerAuthChanged();
                            window.location.assign(returnTo);
                        } else if (mode === "password") {
                            setPassword("");
                            setConfirmation("");
                            setPasswordUpdated(true);
                        } else {
                            setPassword("");
                            setConfirmation("");
                            navigate(checkEmailPath[mode], "push", "replace");
                            // Keep the submit button busy until the form unmounts.
                            return;
                        }
                    } catch (error) {
                        reportClientIncident("account.request", error);
                        setError("通信に失敗しました。再度お試しください。");
                    }
                    lock.current = false;
                    setBusy(false);
                    setToken("");
                    captcha.current?.reset();
                }}
            >
                {mode === "password-link" && (
                    <p data-cursor="text">
                        登録済みのメールアドレスに、パスワードの再設定リンクを送信します。
                    </p>
                )}
                {mode !== "password" && mode !== "password-link" && (
                    <Input
                        label={
                            mode === "email"
                                ? "新しいメールアドレス"
                                : "メールアドレス"
                        }
                        value={email}
                        type="email"
                        autoComplete="email"
                        font="mono"
                        disabled={busy}
                        onChange={(e) => setEmail(e.target.value)}
                    />
                )}
                {needsPassword && (
                    <Input
                        label="パスワード"
                        value={password}
                        type="password"
                        autoComplete={
                            mode === "sign-in"
                                ? "current-password"
                                : "new-password"
                        }
                        disabled={busy}
                        onChange={(e) => setPassword(e.target.value)}
                    />
                )}
                {needsPassword && mode !== "sign-in" && (
                    <Input
                        label="パスワードの確認"
                        value={confirmation}
                        type="password"
                        autoComplete="new-password"
                        disabled={busy}
                        onChange={(e) => setConfirmation(e.target.value)}
                    />
                )}
                {signup && (
                    <div className="flex items-center">
                        <Button
                            variant="text"
                            role="checkbox"
                            aria-checked={acceptedTerms}
                            iconName={acceptedTerms ? "squareCheck" : "square"}
                            disabled={busy}
                            aria-label="利用規約に同意する（必須）"
                            onClick={() => setAcceptedTerms(!acceptedTerms)}
                        />
                        <Button href="/docs/law/terms-of-use" variant="text">
                            利用規約
                        </Button>
                        <div data-cursor="text">に同意する</div>
                    </div>
                )}
                {needsCaptcha &&
                    (process.env.NEXT_PUBLIC_ETB_API_TURNSTILE_PUBLISHABLE ? (
                        <Turnstile
                            ref={captcha}
                            siteKey={
                                process.env
                                    .NEXT_PUBLIC_ETB_API_TURNSTILE_PUBLISHABLE
                            }
                            options={{ language: "ja" }}
                            onSuccess={setToken}
                            onExpire={() => setToken("")}
                            onError={() => {
                                setToken("");
                                setError("認証を再試行してください。");
                            }}
                        />
                    ) : (
                        <p role="alert" data-cursor="text">
                            認証の設定が不足しています。
                        </p>
                    ))}
                {error && (
                    <p data-cursor="text" role="alert" className="text-red-500">
                        {error}
                    </p>
                )}
                <Button
                    type="submit"
                    className="w-full"
                    variant="primary"
                    iconName={
                        {
                            "sign-in": "logIn",
                            "sign-up": "chevronRight",
                            recovery: "chevronRight",
                            "password-link": "mail",
                            email: "chevronRight",
                            password: "rotateCcw",
                        }[mode]
                    }
                    loading={busy}
                    disabled={
                        busy ||
                        (needsCaptcha && !token) ||
                        (signup && !acceptedTerms)
                    }
                >
                    {
                        {
                            "sign-in": "サインイン",
                            "sign-up": "続ける",
                            recovery: "続ける",
                            "password-link": "続ける",
                            email: "続ける",
                            password: "変更",
                        }[mode]
                    }
                </Button>
            </form>
            {signup && (
                <Button
                    href="/sign-in"
                    navigation="pop"
                    navigationScope="root"
                    variant="text"
                    iconName="logIn"
                >
                    サインイン
                </Button>
            )}
        </>
    );
    return signup ? <Shell title="サインアップ">{form}</Shell> : form;
}
