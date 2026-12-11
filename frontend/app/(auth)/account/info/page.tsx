import Button from "@/components/ui/Button";
import AccountPage from "../AccountPage";

export default function Page() {
    return (
        <AccountPage title="情報">
            <div className="flex w-full flex-col gap-4">
                <Button
                    className="w-full"
                    iconName="workflow"
                    alignment="left"
                    href="/docs/guides/mcp"
                    prefetch={false}
                >
                    MCPの接続方法
                </Button>
                <Button
                    className="w-full"
                    iconName="fileCode"
                    alignment="left"
                    href="https://github.com/aoi-ihara/Ei-TypeBomb"
                    prefetch={false}
                >
                    ソースコード
                </Button>
                <Button
                    className="w-full"
                    iconName="activity"
                    alignment="left"
                    href="https://status.ei-typebomb.com/ja"
                    prefetch={false}
                >
                    ステータスページ
                </Button>
                <Button
                    className="w-full"
                    iconName="scrollText"
                    alignment="left"
                    href="https://github.com/aoi-ihara/Ei-TypeBomb/releases"
                    prefetch={false}
                >
                    リリースノート
                </Button>
            </div>
        </AccountPage>
    );
}
