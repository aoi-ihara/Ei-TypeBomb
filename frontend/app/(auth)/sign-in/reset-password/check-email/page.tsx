import Shell from "@/components/layout/Shell";

export default function Page() {
    return (
        <Shell title="メールをご確認ください" back="/sign-in/reset-password">
            <p role="status" data-cursor="text">
                対象のアカウントがある場合は、パスワードの再設定メールが届きます。
                このブラウザでメールのリンクを開いてください。
            </p>
        </Shell>
    );
}
