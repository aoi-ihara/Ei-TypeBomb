import AccountPage from "../../../AccountPage";

export default function Page() {
    return (
        <AccountPage
            title="メールをご確認ください"
            backLink="/account/security/password"
        >
            <p role="status" data-cursor="text">
                パスワードの再設定リンクを送信しました。このブラウザでメールのリンクを開いてください。
            </p>
        </AccountPage>
    );
}
