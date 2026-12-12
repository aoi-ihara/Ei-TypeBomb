import type { RoomMastery } from "@/lib/playground/room-mastery";

export default function RoomMasteryBar({
    mastery,
    className,
    crossfade,
}: {
    mastery: RoomMastery;
    className?: string;
    crossfade?: { active: number; gradients: readonly string[] };
}) {
    return (
        <div
            className={`${crossfade ? "relative overflow-hidden" : "room-mastery-enter"} ${className ?? ""} w-full`}
            style={crossfade ? undefined : { background: mastery.gradient }}
            role="progressbar"
            aria-label="単語の記憶安定度の分布"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
                mastery.progress.total
                    ? Math.round(
                          (mastery.progress.masteredNow /
                              mastery.progress.total) *
                              100,
                      )
                    : 0
            }
            aria-valuetext={`${mastery.progress.masteredNow} / ${mastery.progress.total} 語を現在習得。3時間後も ${mastery.progress.masteredAfter3Hours} 語、24時間後も ${mastery.progress.masteredAfter24Hours} 語は維持する予測`}
        >
            {crossfade?.gradients.map((background, index) => (
                <div
                    key={index}
                    aria-hidden="true"
                    className="absolute inset-0 transition-opacity duration-700 ease-in-out motion-reduce:transition-none"
                    style={{
                        background,
                        opacity: crossfade.active === index ? 1 : 0,
                    }}
                />
            ))}
        </div>
    );
}
