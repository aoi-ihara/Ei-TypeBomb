import { cookies } from "next/headers";
import Shell from "@/components/layout/Shell";
import Button from "@/components/ui/Button";
import { confirmationCookie, readConfirmation } from "../state";

export const metadata = { robots: { index: false, follow: false } };

const copy = {
    recovery: [
        "パスワードをリセット",
        "ボタンを押してパスワードの再設定に進んでください。",
        "続ける",
    ],
    email_change: [
        "メールアドレスの変更",
        "ご自身で変更を申し込んだ場合は、「変更を確認」を押してください。",
        "変更を確認",
    ],
    email: [
        "メール認証",
        "ボタンを押してメール認証を完了してください。",
        "確認",
    ],
    unknown: [
        "メール認証",
        "ボタンを押してメール認証を続けてください。",
        "続ける",
    ],
} as const;

const results = {
    "email-error": [
        "メールアドレスの変更を確認できませんでした",
        "リンクが無効か、有効期限が切れています。セキュリティ設定から変更状況を確認し、必要に応じて変更をやり直してください。",
        "/account/security/email",
        "メールアドレス設定",
    ],
    "email-pending": [
        "もう一方のメールをご確認ください",
        "片方のメールアドレスを確認しました。変更を完了するには、もう一方のメールに記載されたリンクから確認してください。",
        "/account/security",
        "セキュリティ設定",
    ],
    "email-complete": [
        "メールアドレスを変更しました",
        "次回からは新しいメールアドレスでサインインしてください。",
        "/account/security",
        "セキュリティ設定",
    ],
    error: [
        "メール認証に失敗しました",
        "リンクが無効か、有効期限が切れています。元の操作からやり直してください。",
        "/sign-in",
        "サインイン",
    ],
} as const;

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<{
        id?: string | string[];
        result?: string | string[];
    }>;
}) {
    const { id, result } = await searchParams;
    const name = confirmationCookie(id);
    const input = name && readConfirmation((await cookies()).get(name)?.value);
    if (input && typeof id === "string") {
        const [title, description, label] = copy[input.flow];
        return (
            <Shell title={title}>
                <p data-cursor="text">{description}</p>
                <form method="post" action="/auth/confirm" className="w-full">
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" variant="primary" className="w-full">
                        {label}
                    </Button>
                </form>
                <Button href="/sign-in" variant="text">
                    キャンセル
                </Button>
            </Shell>
        );
    }

    const [title, description, href, label] =
        !id && typeof result === "string" && Object.hasOwn(results, result)
            ? results[result as keyof typeof results]
            : results.error;
    return (
        <Shell title={title}>
            <p data-cursor="text" role="status">
                {description}
            </p>
            <Button href={href} variant="primary" className="w-full">
                {label}
            </Button>
        </Shell>
    );
}
