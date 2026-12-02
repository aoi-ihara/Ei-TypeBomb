import RoomBrowser from "@/components/layout/RoomBrowser";

export default function RoomNavigationLayout({ children }: { children: React.ReactNode }) {
    return <RoomBrowser>{children}</RoomBrowser>;
}
