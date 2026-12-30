import AccountPage from "../../../AccountPage";

export default function Page() {
    return (
        <AccountPage
            title="メールをご確認ください"
            backLink="/account/security/email"
        >
            <p role="status" data-cursor="text">
                現在のメールアドレスと新しいメールアドレスに確認メールを送信しました。
            </p>
        </AccountPage>
    );
}
