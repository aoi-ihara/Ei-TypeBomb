import Button from "@/components/ui/Button";
import AccountPage from "../../../AccountPage";

export default function Page() {
    return (
        <AccountPage
            title="メールをご確認ください"
            backLink="/account/security/email"
        >
            <p role="status" data-cursor="text">
                現在のメールアドレスと新しいメールアドレスに確認メールを送りました。
                両方のメールに記載されたリンクを開き、それぞれの画面で「変更を確認」を押してください。
            </p>
            <Button
                href="/account/security"
                className="w-full"
                iconName="shield"
            >
                セキュリティに戻る
            </Button>
        </AccountPage>
    );
}
