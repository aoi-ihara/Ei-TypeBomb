"use client";

import { useEffect, useRef } from "react";
import ProgressSignal from "./ProgressSignal";
import { useRouter } from "next/navigation";
import Button from "../ui/Button";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

export function ShellBackButton(props: React.ComponentProps<typeof Button>) {
    return <Button {...props} aria-keyshortcuts="Escape" />;
}

type ShellProps = {
    title?: string;
    children?: React.ReactNode;
    className?: string;
    size?: "small" | "medium" | "large" | "xlarge";
    loading?: boolean;
    animateAppear?: boolean;
    showBackButton?: boolean;
    backLink?: string;
    back?: string;
    onBackClicked?: () => void;
    morphTarget?: boolean | string;
    morphTargetKind?: "room" | "profile";
    roomEditor?: boolean;
    inert?: boolean;
    topAdornment?: React.ReactNode;
};

export default function Shell({
    title,
    children,
    className = "button-group-col items-center px-4",
    size = "medium",
    loading,
    animateAppear = false,
    showBackButton = false,
    backLink,
    back,
    onBackClicked,
    morphTarget = false,
    morphTargetKind = "room",
    roomEditor = false,
    inert,
    topAdornment,
}: ShellProps) {
    const router = useRouter();
    const morphRef = useRef<HTMLDivElement>(null);
    const shellRef = useRef<HTMLDivElement>(null);
    const backHref = back ?? backLink;

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!matchesShortcut(event, "Escape")) return;
            const shell = shellRef.current;
            if (!shell?.isConnected || shell.closest("[inert]")) return;
            const control = Array.from(
                shell.querySelectorAll<HTMLElement>(
                    '[aria-keyshortcuts="Escape"]',
                ),
            ).find(
                (element) =>
                    element.closest("[data-shell-root]") === shell &&
                    !element.closest("[inert]") &&
                    !element.matches(':disabled, [aria-disabled="true"]') &&
                    element.getClientRects().length > 0,
            );
            if (!control) return;
            event.preventDefault();
            control.click();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, []);

    if (loading)
        return (
            <span hidden data-page-without-header>
                <ProgressSignal />
            </span>
        );

    const sizeClass =
        size === "small"
            ? "max-w-xs"
            : size === "medium"
              ? "max-w-md"
              : size === "large"
                ? "max-w-2xl"
                : "max-w-4xl";

    return (
        <div
            ref={shellRef}
            inert={inert}
            data-shell-root
            className="flex flex-col items-center w-full"
            data-room-editor={roomEditor ? "" : undefined}
        >
            <div
                ref={morphRef}
                data-room-detail={
                    typeof morphTarget === "string" &&
                    morphTargetKind === "room"
                        ? ""
                        : undefined
                }
                data-navigation-morph-target={
                    typeof morphTarget === "string"
                        ? morphTarget
                        : morphTarget
                          ? ""
                          : undefined
                }
                className={
                    morphTarget
                        ? `flex w-full flex-col items-center ${sizeClass}`
                        : "contents"
                }
            >
                {topAdornment && (
                    <div className={`relative w-full ${sizeClass}`}>
                        <div className="absolute inset-x-4 top-0 -translate-y-full pointer-events-none overflow-hidden rounded-full">
                            {topAdornment}
                        </div>
                    </div>
                )}
                {title && (
                    <div
                        className={`relative mb-8 flex items-center w-full px-4 ${sizeClass}`}
                    >
                        {(showBackButton || backHref) && (
                            <ShellBackButton
                                variant="text"
                                aria-label="戻る"
                                iconName="chevronLeft"
                                padding="small"
                                href={backHref}
                                navigation={back ? "pop" : undefined}
                                navigationTransition={
                                    morphTarget ? "morph" : "slide"
                                }
                                navigationMorphSource={
                                    morphTarget ? morphRef : undefined
                                }
                                onClick={
                                    !backHref
                                        ? onBackClicked
                                            ? onBackClicked
                                            : () => {
                                                  router.back();
                                              }
                                        : undefined
                                }
                            />
                        )}
                        <div className="w-full flex justify-center">
                            <h1
                                className="w-fit max-w-full text-2xl font-bold font-mono"
                                data-cursor="text"
                            >
                                {title}
                            </h1>
                        </div>
                    </div>
                )}

                <div
                    data-navigation-shell-width
                    className={`${morphTarget ? "" : "pb-[50vh]"} ${sizeClass} w-full ${className} ${
                        animateAppear && "animate-appear origin-top"
                    }`}
                >
                    {children}
                </div>
            </div>
            {morphTarget && (
                <div className="w-full h-[50vh] shrink-0" aria-hidden="true" />
            )}
        </div>
    );
}
