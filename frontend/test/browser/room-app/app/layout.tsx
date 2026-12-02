import "./fixture.css";
import Navigation from "@/components/layout/Navigation";
import RoomBrowser from "@/components/layout/RoomBrowser";

export default function Layout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="ja">
            <body>
                <main className="flex flex-col h-dvh w-full items-center">
                    <Navigation root><RoomBrowser>{children}</RoomBrowser></Navigation>
                </main>
            </body>
        </html>
    );
}
