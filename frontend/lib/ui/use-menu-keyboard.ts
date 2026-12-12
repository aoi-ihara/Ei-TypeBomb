"use client";

import { useEffect, useRef, type RefObject } from "react";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

type Options = {
    open: boolean;
    setOpen: (open: boolean) => void;
    menuRef: RefObject<HTMLDivElement | null>;
    triggerRef: RefObject<HTMLDivElement | null>;
    itemSelector: "[role=menuitem]:not(:disabled)" | "[role=menuitemradio]";
};

/** Share focus restoration, menu navigation, dismissal and scroll locking. */
export function useMenuKeyboard({
    open,
    setOpen,
    menuRef,
    triggerRef,
    itemSelector,
}: Options) {
    const wasOpen = useRef(false);

    useEffect(() => {
        if (!open) {
            if (wasOpen.current)
                triggerRef.current?.querySelector("button")?.focus();
            wasOpen.current = false;
            return;
        }
        wasOpen.current = true;
        const menu = menuRef.current;
        (
            menu?.querySelector<HTMLButtonElement>(
                itemSelector,
            ) ?? menu
        )?.focus();
        const onKeyDown = (event: KeyboardEvent) => {
            if (matchesShortcut(event, "Enter", true)) {
                event.preventDefault();
                setOpen(false);
            }
            if (
                !["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(
                    event.key,
                )
            )
                return;
            const buttons = Array.from(
                menu?.querySelectorAll<HTMLButtonElement>(
                    itemSelector,
                ) ?? [],
            );
            event.preventDefault();
            if (!buttons.length) return;
            const index = buttons.indexOf(
                document.activeElement as HTMLButtonElement,
            );
            const next =
                event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : (index +
                            (event.key === "ArrowUp" ||
                            (event.key === "Tab" && event.shiftKey)
                                ? -1
                                : 1) +
                            buttons.length) %
                        buttons.length;
            buttons[next].focus();
        };
        // Menus consume Escape before the document-level dialog and shell handlers.
        const onEscape = (event: KeyboardEvent) => {
            if (!matchesShortcut(event, "Escape")) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            setOpen(false);
        };
        window.addEventListener("keydown", onEscape, true);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keydown", onEscape, true);
        };
    }, [open, itemSelector, menuRef, triggerRef, setOpen]);
}
