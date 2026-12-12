"use client";

import {
    cloneElement,
    type MouseEventHandler,
    type ReactElement,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import { Icon, type IconName } from "./Icon";
import Morph from "./Morph";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

export type MenuItem = {
    label: string;
    onClick: () => void;
    icon?: IconName;
    disabled?: boolean;
};
type TriggerProps = {
    onClick?: MouseEventHandler<HTMLButtonElement>;
    "aria-haspopup"?: "menu";
    "aria-expanded"?: boolean;
    "aria-controls"?: string;
};
export type MenuProps = {
    name: string;
    button: ReactElement<TriggerProps>;
    items: MenuItem[];
    className?: string;
};

export default function Menu({ name, button, items, className }: MenuProps) {
    const [open, setOpen] = useState(false);
    const [raised, setRaised] = useState(false);
    const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
    const menuId = useId();
    const triggerRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const dockRef = useRef<HTMLDivElement>(null);
    const wasOpen = useRef(false);

    useLayoutEffect(() => {
        if (!anchor) return;

        const syncLayout = () => {
            const rect = anchor.getBoundingClientRect();
            if (triggerRef.current)
                triggerRef.current.style.width = getComputedStyle(anchor).width;
            const menu = menuRef.current;
            const dock = dockRef.current;
            if (!menu || !dock) return;
            const viewport = window.visualViewport;
            const left = (viewport?.offsetLeft ?? 0) + 16;
            const top = (viewport?.offsetTop ?? 0) + 16;
            const width = Math.max(
                0,
                (viewport?.width ?? window.innerWidth) - 32,
            );
            const height = Math.max(
                0,
                (viewport?.height ?? window.innerHeight) - 32,
            );
            menu.style.maxWidth = `${width}px`;
            menu.style.maxHeight = `${height}px`;
            const menuStyle = getComputedStyle(menu);
            const menuWidth = parseFloat(menuStyle.width);
            const menuHeight = parseFloat(menuStyle.height);
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const x = Math.min(
                Math.max(centerX, left + menuWidth / 2),
                left + width - menuWidth / 2,
            );
            const y = Math.min(
                Math.max(centerY, top + menuHeight / 2),
                top + height - menuHeight / 2,
            );
            // Tell the cursor where the menu will END UP, not where the
            // dock currently is during its CSS transition. The cursor's
            // existing springs animate to this destination independently.
            dock.dataset.morphCursorX = String(open ? x : centerX);
            dock.dataset.morphCursorY = String(open ? y : centerY);
            dock.style.transform = open
                ? `translate(${x - centerX}px, ${y - centerY}px)`
                : "translate(0px, 0px)";
            window.dispatchEvent(new Event("morphcursorchange"));
        };
        syncLayout();
        const observer = new ResizeObserver(syncLayout);
        observer.observe(anchor);
        if (menuRef.current) observer.observe(menuRef.current);
        window.addEventListener("resize", syncLayout);
        window.addEventListener("scroll", syncLayout, true);
        window.visualViewport?.addEventListener("resize", syncLayout);
        window.visualViewport?.addEventListener("scroll", syncLayout);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", syncLayout);
            window.removeEventListener("scroll", syncLayout, true);
            window.visualViewport?.removeEventListener("resize", syncLayout);
            window.visualViewport?.removeEventListener("scroll", syncLayout);
        };
    }, [anchor, open]);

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
                "[role=menuitem]:not(:disabled)",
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
                    "[role=menuitem]:not(:disabled)",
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
    }, [open]);

    const showIcon = items.some((item) => item.icon);
    const trigger = cloneElement(button, {
        onClick: (event) => {
            button.props.onClick?.(event);
            if (!event.defaultPrevented) {
                setRaised(true);
                setOpen(true);
            }
        },
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": menuId,
    });

    return (
        <div
            className={`relative inline-block shrink-0 align-middle ${raised ? "z-50" : "z-0"} ${className}`}
            data-picker
        >
            <div ref={setAnchor} className="invisible" aria-hidden="true" inert>
                {button}
            </div>
            <button
                type="button"
                aria-label="メニューを閉じる"
                aria-keyshortcuts="Shift+Enter"
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => setOpen(false)}
                className="fixed inset-0 z-1 cursor-default bg-(--color-background-secondary)/50 motion-reduce:transition-none!"
                style={{
                    visibility: open ? "visible" : "hidden",
                    opacity: open ? 1 : 0,
                    transition: `opacity var(--duration-etb, 400ms) var(--ease-etb, ease), visibility 0s ${open ? "0s" : "var(--duration-etb, 400ms)"}`,
                }}
            />
            <div
                ref={dockRef}
                className="pointer-events-none absolute left-1/2 top-1/2 flex h-0 w-0 items-center justify-center motion-reduce:transition-none!"
                style={{
                    zIndex: 4,
                    transition:
                        "transform var(--duration-etb, 400ms) var(--ease-etb, ease)",
                }}
            >
                {anchor && (
                    <Morph
                        state={open}
                        onSettled={() => {
                            if (!open) setRaised(false);
                        }}
                        first={
                            <div
                                ref={triggerRef}
                                style={{
                                    width: getComputedStyle(anchor).width,
                                }}
                            >
                                {trigger}
                            </div>
                        }
                        last={
                            <div
                                ref={menuRef}
                                id={menuId}
                                role="menu"
                                aria-label={name}
                                tabIndex={-1}
                                className="flex h-fit w-max flex-col overflow-y-auto rounded-2xl bg-(--color-background) p-1 min-w-48"
                            >
                                {items.map((item, index) => (
                                    <div
                                        key={index}
                                        data-cursor="button"
                                        data-cursor-shape="1"
                                        className="shrink-0 rounded-xl"
                                    >
                                        <button
                                            type="button"
                                            role="menuitem"
                                            tabIndex={-1}
                                            disabled={item.disabled}
                                            onClick={() => {
                                                setOpen(false);
                                                item.onClick();
                                            }}
                                            className="ease-etb duration-(--duration-etb) active:scale-95 text-left font-bold cursor-pointer flex w-full min-w-0 gap-2 py-2 px-3 disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            {showIcon && (
                                                <div className="w-6 h-6 shrink-0">
                                                    {item.icon && (
                                                        <Icon
                                                            name={item.icon}
                                                        />
                                                    )}
                                                </div>
                                            )}
                                            <span className="min-w-0 wrap-anywhere">
                                                {item.label}
                                            </span>
                                        </button>
                                    </div>
                                ))}
                            </div>
                        }
                    />
                )}
            </div>
        </div>
    );
}
