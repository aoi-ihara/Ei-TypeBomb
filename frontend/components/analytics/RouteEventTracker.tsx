"use client";

import { getRoomSubroute } from "@/lib/room/urls";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const PostHogEventTracker = dynamic(() => import("./PostHogEventTracker"), {
    ssr: false,
});

/** Only load the DOM-observing tracker where its events can occur. */
export default function RouteEventTracker() {
    const pathname = usePathname() ?? "";
    if (!getRoomSubroute(pathname)) return null;
    return <PostHogEventTracker key={pathname} />;
}
