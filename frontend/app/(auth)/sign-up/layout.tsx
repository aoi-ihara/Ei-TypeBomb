import type { ReactNode } from "react";
import Navigation from "@/components/layout/Navigation";

export default function Layout({ children }: { children: ReactNode }) {
    return <Navigation>{children}</Navigation>;
}
