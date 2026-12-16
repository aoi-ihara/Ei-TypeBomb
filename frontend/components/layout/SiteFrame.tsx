"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RoomListViewerProvider } from "@/components/rooms/RoomListViewerProvider";
import Header from "./Header";
import Navigation from "./Navigation";

const HeaderActionsContext = createContext<HTMLDivElement | null>(null);

export function HeaderActions({ children }: { children: ReactNode }) {
    const target = useContext(HeaderActionsContext);
    return target ? createPortal(children, target) : null;
}

export default function SiteFrame({ children }: { children: ReactNode }) {
    const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(
        null,
    );

    return (
        <RoomListViewerProvider>
            <div
                className="flex h-full min-h-0 w-full shrink-0 flex-col overflow-x-clip"
                data-site-frame
            >
                <Header>
                    <div
                        ref={setHeaderActions}
                        className="contents"
                        data-navigation-header-actions
                    />
                </Header>
                <HeaderActionsContext.Provider value={headerActions}>
                    <Navigation root>{children}</Navigation>
                </HeaderActionsContext.Provider>
            </div>
        </RoomListViewerProvider>
    );
}
