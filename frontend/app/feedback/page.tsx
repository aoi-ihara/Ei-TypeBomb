import type { Metadata } from "next";
import Shell from "@/components/layout/Shell";
import FeedbackForm from "./FeedbackForm";

export const metadata: Metadata = {
    title: "フィードバック | ETB",
};

export default function FeedbackPage() {
    return (
        <Shell
            title="フィードバック"
            showBackButton
            className="flex flex-col gap-4 px-4"
        >
            <FeedbackForm />
        </Shell>
    );
}
