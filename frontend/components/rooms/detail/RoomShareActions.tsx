"use client";

import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import posthog from "posthog-js";
import type { RoomVisibility } from "@/type";
import Button from "@/components/ui/Button";
import Menu from "@/components/ui/Menu";
import { matchesShortcut } from "@/lib/keyboard-shortcuts";

export default function RoomShareActions({
    roomPath,
    roomId,
    visibility,
}: {
    roomPath: string;
    roomId: string;
    visibility: RoomVisibility;
}) {
    const [isCopied, setIsCopied] = useState(false);
    const [showQrCode, setShowQrCode] = useState(false);
    const roomUrl = new URL(
        roomPath,
        process.env.NEXT_PUBLIC_JOIN_LINK!,
    ).toString();

    useEffect(() => {
        if (!showQrCode) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (!matchesShortcut(event, "Enter")) return;
            // Do not let Enter activate the QR trigger that may still have focus.
            event.preventDefault();
            setShowQrCode(false);
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [showQrCode]);

    const handleCopy = async () => {
        await navigator.clipboard.writeText(roomUrl);
        posthog.capture("room_link_copied", { room_id: roomId, visibility });
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 3000);
    };

    const handleShowQrCode = () => {
        if (!showQrCode)
            posthog.capture("room_qr_opened", {
                room_id: roomId,
                visibility,
            });
        setShowQrCode(true);
    };

    return (
        <>
            <div className="grid min-w-0 flex-1">
                <Menu
                    name="共有"
                    button={
                        <Button
                            iconName={isCopied ? "check" : "share"}
                            className="w-full"
                        >
                            共有
                        </Button>
                    }
                    items={[
                        {
                            label: "リンク",
                            icon: "copy",
                            onClick: handleCopy,
                        },
                        {
                            label: "QRコード",
                            icon: "qrCode",
                            onClick: handleShowQrCode,
                        },
                    ]}
                />
                <span className="sr-only" role="status">
                    {isCopied ? "リンクをコピーしました" : ""}
                </span>
            </div>

            <div
                className={`w-full h-full flex justify-center px-8 md:px-16 gap-8 md:gap-16 items-center flex-col fixed top-0 left-0 bg-(--color-background) ${
                    !showQrCode &&
                    "opacity-0 scale-95 blur-md pointer-events-none"
                } z-1000 transition-all overlay duration-(--duration-etb) ease-etb`}
                onClick={() => setShowQrCode(false)}
                inert={!showQrCode}
                role="dialog"
                aria-modal="true"
                aria-hidden={!showQrCode}
                aria-label="セットのQRコード"
                aria-keyshortcuts="Enter"
            >
                <div className="font-extrabold text-cyan-600 text-2xl">
                    Ei-TypeBomb
                </div>
                <div className="w-full bg-(--color-background) gap-8 md:gap-16 flex flex-col lg:flex-row justify-center items-center">
                    <QRCodeSVG
                        value={roomUrl}
                        size={256}
                        fgColor="var(--color-foreground)"
                        bgColor="var(--color-background)"
                        className="text-(--color-foreground) md:shrink-0"
                    />
                    <div className="w-64 lg:w-0.5 h-0.5 lg:h-64 bg-(--color-border) shrink-0"></div>
                    <div className="flex items-center justify-center">
                        <div className="font-bold bg-(--color-background-secondary) px-4 py-2 rounded-lg font-mono text-center tracking-wider leading-normal wrap-anywhere text-3xl sm:text-4xl">
                            {roomUrl}
                        </div>
                    </div>
                </div>
                <div className="opacity-50">Returnまたはクリックで閉じる。</div>
            </div>
        </>
    );
}
