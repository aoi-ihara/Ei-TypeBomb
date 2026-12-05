import type { ReactNode } from "react";
import RoomBrowser from "@/components/layout/RoomBrowser";

export default function Layout({ children }: { children: ReactNode }) {
    return <RoomBrowser feed>{children}</RoomBrowser>;
}
