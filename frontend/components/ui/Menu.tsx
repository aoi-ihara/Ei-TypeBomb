"use client";

import {
    cloneElement,
    type MouseEventHandler,
    type ReactElement,
    useId,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import { Icon, type IconName } from "./Icon";
import Morph from "./Morph";
import { useMenuKeyboard } from "@/lib/ui/use-menu-keyboard";
import {
    observeMorphMenuLayout,
    syncMorphMenuPosition,
} from "@/lib/ui/morph-menu-layout";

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

    useLayoutEffect(() => {
        if (!anchor) return;

        const syncLayout = () => {
            if (triggerRef.current)
                triggerRef.current.style.width = getComputedStyle(anchor).width;
            syncMorphMenuPosition(
                anchor,
                menuRef.current,
                dockRef.current,
                open,
            );
        };
        return observeMorphMenuLayout(anchor, menuRef.current, syncLayout);
    }, [anchor, open]);

    useMenuKeyboard({
        open,
        setOpen,
        menuRef,
        triggerRef,
        itemSelector: "[role=menuitem]:not(:disabled)",
    });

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
