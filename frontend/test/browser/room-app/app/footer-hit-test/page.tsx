"use client";

import { useState } from "react";
import { Footer } from "@/components/layout/Footer";

export default function FooterHitTestPage() {
    const [clicks, setClicks] = useState(0);

    return (
        <>
            <button
                type="button"
                className="fixed inset-x-0 bottom-0 h-16"
                onClick={() => setClicks((count) => count + 1)}
            >
                背面のボタン
            </button>
            <output data-testid="behind-clicks">{clicks}</output>
            <Footer />
        </>
    );
}
