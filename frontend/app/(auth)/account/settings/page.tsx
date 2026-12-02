import AccountPage from "../AccountPage";
import UserSettings from "@/components/account/settings/UserSettings";

export default function Page() {
    return (
        <AccountPage title="設定">
            <UserSettings />
        </AccountPage>
    );
}
