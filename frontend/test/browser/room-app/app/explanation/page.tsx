import RoomExplanation from "@/components/rooms/detail/RoomExplanation";

const explanation = Array.from(
    { length: 12 },
    (_, index) => `説明文の${index + 1}行目です。`,
).join("\n");

export default function ExplanationFixture() {
    return (
        <section className="w-64">
            <RoomExplanation explanation={explanation} />
        </section>
    );
}
