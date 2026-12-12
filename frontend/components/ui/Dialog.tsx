import React, { useEffect, useLayoutEffect } from "react";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

type DialogProps = {
    open: boolean;
    onClose: () => void;
    title: string;
    description?: string;
    children?: React.ReactNode;
    className?: string;
    alignment?: "horizontal" | "vertical";
    size?: "large" | "small" | "middle";
};

export default function Dialog({
    open,
    onClose,
    title,
    description,
    children,
    className = "",
    alignment = "horizontal",
    size = "small",
}: DialogProps) {
    useEffect(() => {
        if (!open) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (matchesShortcut(event, "Enter", true)) {
                event.preventDefault();
                onClose();
            }
        };

        document.addEventListener("keydown", handleKeyDown);

        return () => {
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [open, onClose]);

    useEffect(() => {
        if (!open) return;

        const originalOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.body.style.overflow = originalOverflow;
        };
    }, [open]);

    useLayoutEffect(() => {
        window.dispatchEvent(new Event("morphcursorchange"));
    }, [open]);

    return (
        <div
            className={`fixed inset-0 z-4 ${open ? "bg-(--color-background-secondary)/50" : "opacity-0 pointer-events-none"} transition-all duration-750 ease-etb`}
            inert={!open}
        >
            <div
                className={`flex items-center h-full justify-center ${!open && "scale-110 blur-md"} transition-all duration-(--duration-etb) ease-etb`}
                role="dialog"
                aria-modal="true"
                aria-labelledby="dialog-title"
                aria-describedby={
                    description ? "dialog-description" : undefined
                }
            >
                <button
                    type="button"
                    aria-label="ダイアログを閉じる"
                    aria-keyshortcuts="Shift+Enter"
                    onClick={onClose}
                    className={`absolute inset-0 cursor-default transition-all duration-(--duration-etb) ease-etb`}
                />

                <div className="max-w-full w-full flex justify-center max-h-dvh p-4 overflow-scroll">
                    <div
                        className={`relative z-8 w-full ${size === "middle" ? "max-w-md" : size === "large" ? "max-w-2xl" : "max-w-xs"} rounded-3xl bg-(--color-background) p-4 ${className}`}
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex flex-col gap-2 pt-1 px-3">
                            <div
                                id="dialog-title"
                                className="text-lg font-bold text-(--color-foreground)"
                                data-cursor="text"
                            >
                                {title}
                            </div>

                            {description && (
                                <div id="dialog-description" data-cursor="text">
                                    {description}
                                </div>
                            )}
                        </div>

                        {children && (
                            <div
                                className={`mt-4 items-center justify-end ${alignment === "vertical" ? "button-group-col" : "button-group"}`}
                            >
                                {children}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
