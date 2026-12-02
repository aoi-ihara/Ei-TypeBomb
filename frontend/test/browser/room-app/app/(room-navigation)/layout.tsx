import RoomBrowser from "@/components/layout/RoomBrowser";

export default function Layout({ children }: { children: React.ReactNode }) {
    return <RoomBrowser>{children}</RoomBrowser>;
}
