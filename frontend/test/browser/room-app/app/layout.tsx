import "./fixture.css";
import SiteFrame from "@/components/layout/SiteFrame";

export default function Layout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="ja">
            <body>
                <main className="flex flex-col h-dvh w-full items-center">
                    <SiteFrame>{children}</SiteFrame>
                </main>
            </body>
        </html>
    );
}
