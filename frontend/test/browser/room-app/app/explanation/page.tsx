import RoomExplanation from "@/components/rooms/detail/RoomExplanation";

const explanation = Array.from(
    { length: 12 },
    (_, index) => `説明文の${index + 1}行目です。`,
).join("\n");

export default function ExplanationFixture() {
    return (
        <div className="flex w-full flex-col gap-4">
            <section aria-label="長い複数行の説明" className="w-64">
                <RoomExplanation explanation={explanation} />
            </section>
            <section
                aria-label="幅で折り返す説明"
                className="w-[12ch] font-mono leading-6"
            >
                <RoomExplanation explanation="abcdefghij klmnopqrst uvwxyzabcd" />
            </section>
            <section
                aria-label="折り返しと同じ位置で改行する説明"
                className="w-[12ch] font-mono leading-6"
            >
                <RoomExplanation
                    explanation={"abcdefghij\nklmnopqrst\nuvwxyzabcd"}
                />
            </section>
            <section aria-label="短い複数行の説明" className="w-64">
                <RoomExplanation explanation={"短い説明です。\n次の行です。"} />
            </section>
        </div>
    );
}
