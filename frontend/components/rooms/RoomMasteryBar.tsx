import type { RoomMastery } from "@/lib/playground/room-mastery";

export default function RoomMasteryBar({
    mastery,
    className,
}: {
    mastery: RoomMastery;
    className?: string;
}) {
    return (
        <div
            className={`room-mastery-enter ${className} w-full`}
            style={{ background: mastery.gradient }}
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
        />
    );
}
