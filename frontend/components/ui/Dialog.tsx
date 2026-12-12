"use client";

import {
    type ReactNode,
    useCallback,
    useEffect,
    useEffectEvent,
    useId,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import { createPortal } from "react-dom";
import Morph from "./Morph";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

export type DialogProps = {
    open: boolean;
    onClose: () => void;
    title: string;
    /** Optional origin for a Morph transition. Omit for a regular dialog. */
    button?: ReactNode;
    description?: string;
    children?: ReactNode;
    className?: string;
    alignment?: "horizontal" | "vertical";
    size?: "large" | "small" | "middle";
};

export default function Dialog({
    open,
    onClose,
    title,
    button,
    description,
    children,
    className = "",
    alignment = "horizontal",
    size = "small",
}: DialogProps) {
    const hasOrigin = button !== undefined;
    const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    const dockRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const openSettledRef = useRef(false);
    const id = useId();
    const closeFromKeyboard = useEffectEvent(() => onClose());
    const attachAnchor = useCallback((element: HTMLDivElement | null) => {
        anchorRef.current = element;
        setAnchor(element);
    }, []);

    useLayoutEffect(() => {
        if (!hasOrigin || !anchor || !dockRef.current) return;
        const element = anchorRef.current!;
        const dock = dockRef.current;
        let animation: Animation | undefined;
        let disposed = false;
        let focusFrame = 0;
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const syncWidth = () => {
            const rect = anchor.getBoundingClientRect();
            if (triggerRef.current)
                triggerRef.current.style.width = `${rect.width}px`;
            return {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
            };
        };
        const showAnchor = () => {
            element.style.opacity = "1";
            dock.style.opacity = "0";
        };
        const showMorph = () => {
            element.style.opacity = "0";
            dock.style.opacity = "1";
        };
        element.inert = open;
        if (open) element.setAttribute("aria-hidden", "true");
        else element.removeAttribute("aria-hidden");
        dock.inert = !open;
        const origin = syncWidth();
        const hadPosition = dock.style.left !== "";
        const from =
            dock.style.opacity === "0" || !hadPosition
                ? origin
                : {
                      x: parseFloat(getComputedStyle(dock).left),
                      y: parseFloat(getComputedStyle(dock).top),
                  };
        const to = open
            ? { x: window.innerWidth / 2, y: window.innerHeight / 2 }
            : origin;
        dock.dataset.morphCursorX = String(to.x);
        dock.dataset.morphCursorY = String(to.y);
        dock.style.transition = "none";
        dock.style.left = `${to.x}px`;
        dock.style.top = `${to.y}px`;
        const finish = () => {
            if (disposed) return;
            animation = undefined;
            if (!open) {
                showAnchor();
                if (hadPosition) {
                    focusFrame = window.setTimeout(() => {
                        if (!disposed)
                            element
                                .querySelector<HTMLElement>(
                                    ":is(button, a[href], [tabindex]):not([tabindex='-1'], [inert], [inert] *)",
                                )
                                ?.focus({ preventScroll: true });
                    }, 0);
                }
            }
            window.dispatchEvent(new Event("morphcursorchange"));
        };
        if (!open && !hadPosition) {
            showAnchor();
        } else {
            showMorph();
            const css = getComputedStyle(dock);
            const token =
                css.getPropertyValue("--duration-etb").trim() || "400ms";
            const duration =
                parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
            if (motion.matches || !Number.isFinite(duration) || duration <= 0)
                finish();
            else {
                animation = dock.animate(
                    [
                        { left: `${from.x}px`, top: `${from.y}px` },
                        { left: `${to.x}px`, top: `${to.y}px` },
                    ],
                    {
                        duration,
                        easing:
                            css.getPropertyValue("--ease-etb").trim() || "ease",
                    },
                );
                animation.onfinish = finish;
            }
        }
        window.dispatchEvent(new Event("morphcursorchange"));
        const resize = () => {
            syncWidth();
            if (open && !animation) {
                dock.style.left = `${window.innerWidth / 2}px`;
                dock.style.top = `${window.innerHeight / 2}px`;
                dock.dataset.morphCursorX = String(window.innerWidth / 2);
                dock.dataset.morphCursorY = String(window.innerHeight / 2);
                window.dispatchEvent(new Event("morphcursorchange"));
            }
        };
        const observer = new ResizeObserver(resize);
        observer.observe(anchor);
        window.addEventListener("resize", resize);
        return () => {
            disposed = true;
            window.clearTimeout(focusFrame);
            if (animation) {
                const css = getComputedStyle(dock);
                const left = css.left;
                const top = css.top;
                animation.cancel();
                dock.style.left = left;
                dock.style.top = top;
            }
            observer.disconnect();
            window.removeEventListener("resize", resize);
        };
    }, [hasOrigin, anchor, open]);

    useEffect(() => {
        if (!open || (hasOrigin && !anchor)) return;
        const dialog = dialogRef.current;
        const focusable = () =>
            Array.from(
                dialog?.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
                ) ?? [],
            ).filter(
                (element) =>
                    !element.closest("[inert]") &&
                    element.getClientRects().length > 0,
            );
        if (hasOrigin)
            (focusable()[0] ?? dialog)?.focus({ preventScroll: true });
        const onKeyDown = (event: KeyboardEvent) => {
            if (matchesShortcut(event, "Enter", true)) {
                event.preventDefault();
                closeFromKeyboard();
            }
            if (hasOrigin && event.key === "Tab") {
                const elements = focusable();
                const index = elements.indexOf(
                    document.activeElement as HTMLElement,
                );
                if (!elements.length) {
                    event.preventDefault();
                    dialog?.focus();
                } else if (
                    event.shiftKey
                        ? index <= 0
                        : index === elements.length - 1 || index === -1
                ) {
                    event.preventDefault();
                    elements[event.shiftKey ? elements.length - 1 : 0].focus();
                }
            }
        };
        const onEscape = (event: KeyboardEvent) => {
            if (!matchesShortcut(event, "Escape")) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            closeFromKeyboard();
        };
        if (hasOrigin) document.addEventListener("keydown", onEscape, true);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", onKeyDown);
            if (hasOrigin) document.removeEventListener("keydown", onEscape, true);
        };
    }, [hasOrigin, anchor, open]);

    // The ordinary dialog keeps its existing fade/scale presentation.
    useLayoutEffect(() => {
        if (!hasOrigin)
            window.dispatchEvent(new Event("morphcursorchange"));
    }, [hasOrigin, open]);

    const content = (
        <>
            <div className="flex flex-col gap-2 px-3 pt-1">
                <div
                    id={`${id}-title`}
                    className="text-lg font-bold text-(--color-foreground)"
                    data-cursor="text"
                >
                    {title}
                </div>
                {description && (
                    <div
                        id={`${id}-description`}
                        data-cursor="text"
                    >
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
        </>
    );

    if (!hasOrigin) {
        return (
            <div
                className={`fixed inset-0 z-4 ${open ? "bg-(--color-background-secondary)/50" : "opacity-0 pointer-events-none"} transition-all duration-750 ease-etb`}
                inert={!open}
                aria-hidden={!open}
            >
                <div
                    className={`flex items-center h-full justify-center ${!open && "scale-110 blur-md"} transition-all duration-(--duration-etb) ease-etb`}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={`${id}-title`}
                    aria-describedby={description ? `${id}-description` : undefined}
                >
                    <button
                        type="button"
                        aria-label="ダイアログを閉じる"
                        aria-keyshortcuts="Shift+Enter"
                        onClick={onClose}
                        className="absolute inset-0 cursor-default transition-all duration-(--duration-etb) ease-etb"
                    />
                    <div className="max-w-full w-full flex justify-center max-h-dvh p-4 overflow-scroll">
                        <div
                            className={`relative z-8 w-full ${size === "middle" ? "max-w-md" : size === "large" ? "max-w-2xl" : "max-w-xs"} rounded-3xl bg-(--color-background) p-4 ${className}`}
                            onClick={(event) => event.stopPropagation()}
                        >
                            {content}
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <>
            <div
                ref={attachAnchor}
                className="inline-block w-full shrink-0 align-middle :w-full"
            >
                {button}
            </div>
            {anchor &&
                createPortal(
                    <div
                        className="pointer-events-none fixed inset-0 z-50"
                        data-morph-dialog
                    >
                        <button
                            type="button"
                            aria-label="ダイアログを閉じる"
                            aria-keyshortcuts="Shift+Enter"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={() => {
                                if (openSettledRef.current) onClose();
                            }}
                            className="absolute inset-0 cursor-default bg-(--color-background-secondary)/50 motion-reduce:transition-none!"
                            style={{
                                opacity: open ? 1 : 0,
                                pointerEvents: open ? "auto" : "none",
                                visibility: open ? "visible" : "hidden",
                                transition: `opacity var(--duration-etb, 400ms) var(--ease-etb, ease), visibility 0s ${open ? "0s" : "var(--duration-etb, 400ms)"}`,
                            }}
                        />
                        <div
                            ref={dockRef}
                            aria-hidden={!open}
                            className="absolute flex h-0 w-0 items-center justify-center motion-reduce:transition-none!"
                        >
                            <Morph
                                state={open}
                                onSettled={() => {
                                    openSettledRef.current = open;
                                }}
                                first={
                                    <div
                                        ref={triggerRef}
                                        className=":w-full"
                                        style={{
                                            width: anchor.getBoundingClientRect()
                                                .width,
                                        }}
                                    >
                                        {button}
                                    </div>
                                }
                                last={
                                    <div
                                        ref={dialogRef}
                                        role="dialog"
                                        aria-modal="true"
                                        aria-labelledby={`${id}-title`}
                                        aria-describedby={
                                            description
                                                ? `${id}-description`
                                                : undefined
                                        }
                                        tabIndex={-1}
                                        className={`max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-3xl bg-(--color-background) p-4 outline-none ${size === "middle" ? "w-md" : size === "large" ? "w-2xl" : "w-xs"} ${className}`}
                                    >
                                        {content}
                                    </div>
                                }
                            />
                        </div>
                    </div>,
                    anchor.ownerDocument.body,
                )}
        </>
    );
}
