import { Icon } from "@/components/ui/Icon";

export default function RoomExplanation({
    explanation,
}: {
    explanation: string;
}) {
    return (
        <div className="relative min-w-0 pb-[52px]" data-room-explanation>
            <details className="group peer">
                {/* Keep the native disclosure control below both text states. */}
                <summary
                    className="absolute bottom-0 left-0 flex min-h-9 w-fit cursor-pointer list-none items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-bold transition-transform duration-(--duration-etb) ease-etb active:scale-95 [&::-webkit-details-marker]:hidden"
                    data-cursor="button"
                    data-cursor-shape="1"
                >
                    <Icon
                        name="chevronDown"
                        className="shrink-0 group-open:hidden"
                    />
                    <span className="group-open:hidden">もっと見る</span>
                    <span className="hidden group-open:inline">閉じる</span>
                </summary>
                <div
                    className="whitespace-pre-wrap wrap-anywhere"
                    data-room-explanation-full
                    data-cursor="text"
                >
                    {explanation}
                </div>
            </details>
            <div
                className="line-clamp-3 whitespace-normal wrap-anywhere peer-open:hidden"
                data-room-explanation-preview
                data-cursor="text"
            >
                {explanation}
            </div>
        </div>
    );
}
