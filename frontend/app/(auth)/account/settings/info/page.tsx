import Button from "@/components/ui/Button";
import AccountPage from "../../AccountPage";

export default function Page() {
    return (
        <AccountPage title="情報" backLink="/account/settings">
            <div className="flex w-full flex-col gap-4">
                <Button
                    className="w-full"
                    iconName="squareArrowOutUpRight"
                    alignment="left"
                    href="https://github.com/Jony-Byte/Ei-TypeBomb"
                    prefetch={false}
                >
                    GitHubリポジトリ
                </Button>
                <Button
                    className="w-full"
                    iconName="squareArrowOutUpRight"
                    alignment="left"
                    href="https://status.ei-typebomb.com"
                    prefetch={false}
                >
                    ステータスページ
                </Button>
                <Button
                    className="w-full"
                    iconName="squareArrowOutUpRight"
                    alignment="left"
                    href="https://github.com/Jony-Byte/Ei-TypeBomb/releases"
                    prefetch={false}
                >
                    バージョン情報
                </Button>
            </div>
        </AccountPage>
    );
}
