"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import Button from "./Button";
import { Icon } from "./Icon";
import Morph from "./Morph";
import { useMenuKeyboard } from "@/lib/ui/use-menu-keyboard";
import {
    observeMorphMenuLayout,
    syncMorphMenuPosition,
} from "@/lib/ui/morph-menu-layout";

export type PickerProps = {
    name: string;
    labelPrefix?: string;
    items: string[];
    selection: number;
    onSelected: (index: number) => void;
    itemIcons: (string | null)[];
    padding?: "small" | "middle" | "large";
};

export default function Picker({
    name,
    labelPrefix,
    items,
    selection,
    onSelected,
    itemIcons,
    padding = "large",
}: PickerProps) {
    const [open, setOpen] = useState(false);
    const [raised, setRaised] = useState(false);
    const menuId = useId();
    const sizeRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const dockRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const element = sizeRef.current;
        if (!element) return;

        const syncLayout = () =>
            syncMorphMenuPosition(
                element,
                menuRef.current,
                dockRef.current,
                open,
            );
        return observeMorphMenuLayout(element, menuRef.current, syncLayout);
    }, [open]);

    useMenuKeyboard({
        open,
        setOpen,
        menuRef,
        triggerRef,
        itemSelector: "[role=menuitemradio]",
    });

    const label = items[selection] ?? name;
    const triggerLabel = labelPrefix ? `${labelPrefix}: ${label}` : label;
    const showCheck = items.some((_, index) => index === selection);
    const showIcon = items.some((_, index) => Boolean(itemIcons[index]));

    return (
        <div
            className={`relative inline-block shrink-0 w-full align-middle ${raised ? "z-50" : "z-0"}`}
            data-picker
        >
            <div
                ref={sizeRef}
                className="invisible w-full"
                aria-hidden="true"
                inert
            >
                <Button
                    iconName="chevronsUpDown"
                    padding={padding}
                    className="w-full"
                >
                    <span>{triggerLabel}</span>
                </Button>
            </div>
            <button
                type="button"
                aria-label="ピッカーを閉じる"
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
                className="pointer-events-none absolute left-0 top-1/2 flex h-0 w-full items-center justify-center [container-type:inline-size] motion-reduce:transition-none!"
                style={{
                    zIndex: 4,
                    transition:
                        "transform var(--duration-etb, 400ms) var(--ease-etb, ease)",
                }}
            >
                <Morph
                    state={open}
                    onSettled={() => {
                        if (!open) setRaised(false);
                    }}
                    first={
                        <div ref={triggerRef} className="w-[100cqw]">
                            <Button
                                iconName="chevronsUpDown"
                                className="w-full"
                                onClick={() => {
                                    setRaised(true);
                                    setOpen(true);
                                }}
                                aria-haspopup="menu"
                                padding={padding}
                                alignment="left"
                                aria-expanded={open}
                                aria-controls={menuId}
                            >
                                <span>{triggerLabel}</span>
                            </Button>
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
                                        role="menuitemradio"
                                        aria-checked={index === selection}
                                        tabIndex={-1}
                                        onClick={() => {
                                            setOpen(false);
                                            onSelected(index);
                                        }}
                                        className="ease-etb duration-(--duration-etb) active:scale-95 text-left font-bold cursor-pointer flex w-full min-w-0 gap-2 py-2 px-3"
                                    >
                                        {showCheck && (
                                            <span
                                                aria-hidden="true"
                                                className="w-6 h-6 shrink-0"
                                            >
                                                {index === selection && (
                                                    <Icon name="check" />
                                                )}
                                            </span>
                                        )}
                                        {showIcon && (
                                            <div
                                                aria-hidden="true"
                                                className="w-6 h-6 shrink-0"
                                            >
                                                {itemIcons[index] && (
                                                    <Icon
                                                        name={itemIcons[index]}
                                                    />
                                                )}
                                            </div>
                                        )}
                                        <span className="min-w-0 wrap-anywhere">
                                            {item}
                                        </span>
                                    </button>
                                </div>
                            ))}
                        </div>
                    }
                />
            </div>
        </div>
    );
}
