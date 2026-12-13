"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Dialog from "@/components/ui/Dialog";

export default function DialogFixture() {
    const [plainOpen, setPlainOpen] = useState(false);
    const [morphOpen, setMorphOpen] = useState(false);

    return (
        <div className="w-full max-w-xs flex flex-col gap-4">
            <Button onClick={() => setPlainOpen(true)}>通常を開く</Button>
            <Dialog
                title="通常のダイアログ"
                description="通常の説明"
                open={plainOpen}
                onClose={() => setPlainOpen(false)}
            >
                <Button onClick={() => setPlainOpen(false)}>
                    通常を閉じる
                </Button>
            </Dialog>
            <Dialog
                button={
                    <Button onClick={() => setMorphOpen(true)}>
                        Morphを開く
                    </Button>
                }
                title="Morphダイアログ"
                description="Morphの説明"
                open={morphOpen}
                onClose={() => setMorphOpen(false)}
                alignment="vertical"
            >
                <Button onClick={() => setMorphOpen(false)}>
                    Morphを閉じる
                </Button>
                <Button onClick={() => setMorphOpen(false)}>完了</Button>
            </Dialog>
        </div>
    );
}
