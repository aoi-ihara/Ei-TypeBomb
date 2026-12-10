import type { Metadata } from "next";
import Shell from "@/components/layout/Shell";
import FeedbackForm from "./FeedbackForm";

export const metadata: Metadata = {
    title: "フィードバック | ETB",
};

export default function FeedbackPage() {
    return (
        <Shell title="フィードバック" className="flex flex-col gap-4 px-4">
            <p data-cursor="text">
                Ei-TypeBombについて、気になったことや改善してほしいことを自由に書いてください。
            </p>
            <FeedbackForm />
        </Shell>
    );
}
