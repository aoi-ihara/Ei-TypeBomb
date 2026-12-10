import type { ReactNode } from "react";
import Navigation from "@/components/layout/Navigation";
import Sidebar, { type SidebarItem } from "@/components/layout/Sidebar";
import AccountSignOut from "@/components/account/settings/AccountSignOut";
import requireAccountUser from "./require-account-user";

const items: SidebarItem[] = [
    { label: "環境設定", iconName: "settings", href: "/account/settings" },
    { label: "連携", iconName: "layoutGrid", href: "/account/integrations" },
    { label: "セキュリティ", iconName: "shield", href: "/account/security" },
    { label: "情報", iconName: "info", href: "/account/info" },
];

export default async function Layout({ children }: { children: ReactNode }) {
    const user = await requireAccountUser();

    return (
        <Sidebar items={items} actions={<AccountSignOut user={user} />}>
            <Navigation>{children}</Navigation>
        </Sidebar>
    );
}
