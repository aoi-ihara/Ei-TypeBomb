"use client";

import Link from "next/link";

export function Footer() {
    return (
        <div
            data-navigation-footer
            className="text-xs w-full flex fixed opacity-50 justify-center md:justify-start bottom-3 pointer-events-none"
        >
            <div className="flex w-fit md:px-4">
                <div>
                    © 2026 vgnz93hs. Licensed under the MIT License.
                </div>
                <div
                    data-cursor="button"
                    data-cursor-shape="1"
                    className="rounded-xs px-0.5"
                >
                    <Link
                        href="/docs/law/terms-of-use"
                        className="underline active:no-underline active:scale-95 transition-all duration-(--duration-etb) ease-etb flex pointer-events-auto"
                    >
                        利用規約
                    </Link>
                </div>
            </div>
        </div>
    );
}
