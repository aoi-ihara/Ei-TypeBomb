"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { unstable_rethrow, useParams, usePathname, useRouter, useSelectedLayoutSegments } from "next/navigation";
import posthog from "posthog-js";
import Header from "@/components/layout/Header";
import Sidebar from "@/components/layout/Sidebar";
import Navigation from "@/components/layout/Navigation";
import { RoomListViewerProvider, useRoomListViewer } from "@/components/rooms/RoomListViewerProvider";
import Button from "@/components/ui/Button";
import Menu from "@/components/ui/Menu";
import { identifyPostHogUser } from "@/lib/analytics/posthog-identity";
import { getSignInUrl } from "@/lib/auth/sign-in-url";
import { signOut } from "@/lib/auth/sign-out";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { getRoomListNavigationItems } from "@/lib/room/list-navigation";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";

const getSidebarItems = (signedIn: boolean) =>
    getRoomListNavigationItems(signedIn).map(({ label, iconName, url }) => ({
        label,
        iconName,
        href: url,
    }));
const publicItems = getSidebarItems(false);
const signedInItems = getSidebarItems(true);
const RoomListBackContext = createContext("/");

export function useRoomListBackHref() {
    return useContext(RoomListBackContext);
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
        return <Button variant="text" onClick={viewer.retry}>再読み込み</Button>;
    }
    if (!currentUser) {
        return <Button variant="text" onClick={() => navigate(getSignInUrl())}>サインイン</Button>;
    }
    return (
        <Menu
            name="ユーザーアクション"
            button={<Button variant="text" iconName="circleUserRound">ユーザー</Button>}
            items={[
                { label: "ユーザー設定", icon: "userRoundCog", onClick: () => navigate("/account") },
                { label: "サインアウト", icon: "logOut", onClick: handleSignOut },
            ]}
        />
    );
}

export default function RoomBrowser({ children }: { children: ReactNode }) {
    // The root layout now owns the shared browse chrome, keeping it mounted
    // across feeds, profiles and room details without an extra route group.
    const [section, ...segments] = useSelectedLayoutSegments() ?? [];
    const params = useParams();
    const handle = params?.username;
    const link = params?.link;
    const isFeed = section === "(browse)";
    const isUserRoute = typeof handle === "string";
    const isLegacyFullScreen = typeof handle === "string" && !handle.startsWith("@") &&
        (link === "edit" || link === "offline" || link === "online");
    if ((!isFeed && !isUserRoute) || isLegacyFullScreen ||
        segments.includes("(game)") || segments.includes("(editor)")) return children;

    return (
        <RoomListViewerProvider>
            <BrowseChrome isFeed={isFeed}>{children}</BrowseChrome>
        </RoomListViewerProvider>
    );
}

function BrowseChrome({ children, isFeed }: { children: ReactNode; isFeed: boolean }) {
    const pathname = usePathname();
    const roomNavigation = useRoomNavigation();
    const [backHref, setBackHref] = useState(() => roomNavigation?.listBackPath(pathname) ?? "/");
    // Keep the last public-facing list URL across the shared browse layout.
    // Rewritten feeds use the browser pathname, never their internal route.
    const listPath = pathname?.replace(/\/+$/, "") || "/";
    if (isFeed && signedInItems.some(({ href }) => href === listPath) && backHref !== listPath) {
        setBackHref(listPath);
    }
    const { snapshot, signedInHint } = useRoomListViewer();
    const signedIn = snapshot.status === "idle" ? signedInHint : Boolean(snapshot.currentUser);

    return (
        <>
            <Header>{isFeed && <ViewerActions />}</Header>
            {/* A room gate hides the rail without replacing the shared layout. */}
            <div className="w-full [&:has([data-room-password-gate])_[data-sidebar-navigation]]:hidden">
                <Sidebar items={signedIn ? signedInItems : publicItems}>
                    <RoomListBackContext.Provider value={backHref}>
                        <Navigation roomBrowse>{children}</Navigation>
                    </RoomListBackContext.Provider>
                </Sidebar>
            </div>
        </>
    );
}
