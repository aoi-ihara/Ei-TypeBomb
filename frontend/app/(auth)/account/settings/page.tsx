import Button from "@/components/ui/Button";
import AccountPage from "../AccountPage";

export default function Page() {
    return (
        <AccountPage title="環境設定">
            <div className="flex w-full flex-col gap-4">
                <Button
                    className="w-full"
                    iconName="volume2"
                    alignment="left"
                    href="/account/settings/audio"
                    navigation="push"
                >
                    音声
                </Button>
                <Button
                    className="w-full"
                    iconName="palette"
                    alignment="left"
                    href="/account/settings/appearance"
                    navigation="push"
                >
                    外観
                </Button>
                <Button
                    className="w-full"
                    iconName="info"
                    alignment="left"
                    href="/account/settings/info"
                    navigation="push"
                >
                    情報
                </Button>
            </div>
        </AccountPage>
    );
}
