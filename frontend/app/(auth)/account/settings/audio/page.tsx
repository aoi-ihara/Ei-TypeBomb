import UserSettings from "@/components/account/settings/UserSettings";
import AccountPage from "../../AccountPage";

export default function Page() {
    return (
        <AccountPage title="音声" backLink="/account/settings">
            <UserSettings section="audio" />
        </AccountPage>
    );
}
