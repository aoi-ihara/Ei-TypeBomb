"use client";

import { useEffect, useRef } from "react";
import {
    createActiveResponseClock,
    setResponseClockActive,
} from "@/lib/response-clock";

/** Count only foreground time while the current answer is active. */
export function useResponseClock(isActive: boolean) {
    const responseClock = useRef(createActiveResponseClock());

    useEffect(() => {
        const syncClock = () =>
            setResponseClockActive(
                responseClock.current,
                isActive && document.visibilityState === "visible",
                performance.now(),
            );
        syncClock();
        document.addEventListener("visibilitychange", syncClock);
        return () => {
            document.removeEventListener("visibilitychange", syncClock);
            setResponseClockActive(
                responseClock.current,
                false,
                performance.now(),
            );
        };
    }, [isActive]);

    return responseClock;
}
