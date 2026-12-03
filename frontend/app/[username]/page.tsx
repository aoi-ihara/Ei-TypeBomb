import { notFound } from "next/navigation";
import RoomBrowser from "@/components/layout/RoomBrowser";
import Shell from "@/components/layout/Shell";
import RoomGrid from "@/components/rooms/RoomGrid";
import { getPublicProfile } from "@/lib/profile/public-profiles";
import { getPublicRoomsForProfile } from "@/lib/room/list-queries";
import { getClaimedViewerId } from "@/lib/auth/session";
import { getProfilePath } from "@/lib/room/urls";
import RoomPage from "@/components/rooms/detail/RoomPage";
import { generateMetadata as roomMetadata } from "@/lib/room/room-metadata";
import { readUserRoute, type UserRouteProps } from "@/lib/room/user-route";

export async function generateMetadata({ params }: UserRouteProps) {
    const route = readUserRoute(await params, "metadata");
    if (route.kind === "room") return roomMetadata(route);
    const profile = await getPublicProfile(route.username);
    if (!profile) return {};
    return {
        title: `${profile.display_name} - ETB`,
        alternates: { canonical: getProfilePath(profile.username) },
    };
}

export default async function ProfilePage({
    params,
    searchParams,
}: UserRouteProps) {
    const route = readUserRoute(await params, "page");
    if (route.kind === "room")
        return RoomPage({ ...route, query: await searchParams });
    const profile = await getPublicProfile(route.username);
    if (!profile) notFound();
    const [rooms, viewerId] = await Promise.all([
        getPublicRoomsForProfile(profile.user_id, profile.username),
        getClaimedViewerId(),
    ]);

    return (
        <RoomBrowser signedIn={Boolean(viewerId)}>
            <Shell
                title={profile.display_name}
                size="xlarge"
                className="flex flex-col gap-4 px-4"
            >
                <p className="font-mono text-xl">@{profile.username}</p>
                {profile.bio && (
                    <p className="whitespace-pre-wrap wrap-anywhere">
                        {profile.bio}
                    </p>
                )}
                <section data-room-list="ready" className="flex flex-col gap-4">
                    {rooms.length > 0 ? (
                        <RoomGrid
                            rooms={rooms}
                            savedIds={[]}
                            editableRoomIds={new Set()}
                        />
                    ) : (
                        <p className="opacity-50">公開ルームはありません。</p>
                    )}
                </section>
            </Shell>
        </RoomBrowser>
    );
}
