import UserSettings from "@/components/account/settings/UserSettings";
import AccountPage from "../../AccountPage";

export default function Page() {
    return (
        <AccountPage title="外観" backLink="/account/settings">
            <UserSettings section="appearance" />
        </AccountPage>
    );
}
