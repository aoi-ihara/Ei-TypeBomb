"use client";

import {
    createContext,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    type ReactNode,
} from "react";
import { unstable_rethrow, usePathname, useRouter } from "next/navigation";
import posthog from "posthog-js";
import { HeaderActions } from "@/components/layout/SiteFrame";
import Sidebar from "@/components/layout/Sidebar";
import Navigation from "@/components/layout/Navigation";
import { useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";
import Button from "@/components/ui/Button";
import Menu from "@/components/ui/Menu";
import { identifyPostHogUser } from "@/lib/analytics/posthog-identity";
import { getSignInUrl } from "@/lib/auth/sign-in-url";
import { signOut } from "@/lib/auth/sign-out";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { getRoomListNavigationItems } from "@/lib/room/list-navigation";
import { getProfilePath, isUsername } from "@/lib/room/urls";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";

const getSidebarItems = (signedIn: boolean) =>
    getRoomListNavigationItems(signedIn).map(({ label, iconName, url }) => ({
        label,
        iconName,
        href: url,
    }));
const publicItems = getSidebarItems(false);
const signedInItems = getSidebarItems(true);
const feedPaths = new Set(signedInItems.map(({ href }) => href));
const RoomBrowserContext = createContext(false);

export function useRoomListBackHref() {
    const pathname = usePathname();
    return useRoomNavigation()?.listBackPath(pathname) ?? "/";
}

function ViewerActions() {
    const router = useRouter();
    const viewer = useRoomListViewer();
    const { currentUser, status } = viewer.snapshot;

    useEffect(() => {
        if (currentUser) identifyPostHogUser(currentUser);
    }, [currentUser]);

    const handleSignOut = async () => {
        // The layout and bookmark UI can survive the action's redirect.
        const previousSnapshot = viewer.resetToGuest();
        posthog.capture("signed_out");
        posthog.reset();
        try {
            await signOut();
            startNavigationProgress();
            router.replace("/");
        } catch (error) {
            unstable_rethrow(error);
            viewer.restore(previousSnapshot);
            if (currentUser) identifyPostHogUser(currentUser);
            console.error("Failed to sign out", error);
        } finally {
            viewer.finishSignOut();
        }
    };

    const navigate = (href: string) => {
        startNavigationProgress();
        router.push(href);
    };

    if (status === "idle") {
        return (
            <div className="invisible pointer-events-none" aria-hidden="true">
                <Button variant="text">サインイン</Button>
            </div>
        );
    }
    if (status === "error") {
        return (
            <Button variant="text" onClick={viewer.retry}>
                再読み込み
            </Button>
        );
    }
    if (!currentUser) {
        return (
            <Button variant="text" onClick={() => navigate(getSignInUrl())}>
                サインイン
            </Button>
        );
    }
    return (
        <Menu
            name="ユーザーアクション"
            button={
                <Button variant="text" iconName="circleUserRound">
                    ユーザー
                </Button>
            }
            items={[
                {
                    label: "ユーザー設定",
                    icon: "userRoundCog",
                    onClick: () => navigate("/account"),
                },
                {
                    label: "サインアウト",
                    icon: "logOut",
                    onClick: handleSignOut,
                },
            ]}
        />
    );
}

export default function RoomBrowser({ children }: { children: ReactNode }) {
    const hasBrowserLayout = useContext(RoomBrowserContext);
    // The shared route layout owns the sidebar, even if a cached page
    // still includes its former RoomBrowser wrapper.
    if (hasBrowserLayout) return children;
    return (
        <RoomBrowserContext.Provider value>
            <RoomBrowserLayout>{children}</RoomBrowserLayout>
        </RoomBrowserContext.Provider>
    );
}

function RoomBrowserLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const { snapshot, enterBrowse, ensureLoaded } = useRoomListViewer();
    useLayoutEffect(enterBrowse, [enterBrowse]);
    useEffect(ensureLoaded, [ensureLoaded]);
    const hasViewer = Boolean(snapshot.currentUser);
    const feed = pathname !== null && feedPaths.has(pathname.replace(/\/+$/, "") || "/");
    const username = snapshot.currentUser?.username;
    const items = useMemo(() => {
        if (!hasViewer) return publicItems;
        if (typeof username !== "string" || !isUsername(username))
            return signedInItems;
        return signedInItems.map((item) =>
            item.href === "/mine"
                ? { ...item, href: getProfilePath(username) }
                : item,
        );
    }, [hasViewer, username]);

    return (
        <>
            {feed && (
                <HeaderActions>
                    <ViewerActions />
                </HeaderActions>
            )}
            <Sidebar items={items} sticky exactMatch>
                <Navigation roomBrowse>{children}</Navigation>
            </Sidebar>
        </>
    );
}
