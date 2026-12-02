import { notFound } from "next/navigation";
import Shell from "@/components/layout/Shell";
import RoomGrid from "@/components/rooms/RoomGrid";
import { getPublicProfile } from "@/lib/profile/public-profiles";
import { getPublicRoomsForProfile } from "@/lib/room/list-queries";
import { getProfilePath, getProfileUsername } from "@/lib/room/urls";
import RoomPage from "@/components/rooms/detail/RoomPage";
import { generateMetadata as roomMetadata } from "@/lib/room/room-metadata";
import { legacyRoomParams, type UserRouteProps } from "@/lib/room/user-route";

type Props = UserRouteProps;

async function loadProfile({ params }: Props) {
    const username = getProfileUsername((await params).username);
    if (!username) notFound();
    const profile = await getPublicProfile(username);
    if (!profile) notFound();
    return profile;
}

export async function generateMetadata(props: Props) {
    const { username: handle } = await props.params;
    if (!handle.startsWith("@")) return roomMetadata({ params: Promise.resolve(legacyRoomParams(handle)) });
    const { display_name, username } = await loadProfile(props);
    return {
        title: `${display_name} - ETB`,
        alternates: { canonical: getProfilePath(username) },
    };
}

export default async function ProfilePage(props: Props) {
    const { username: handle } = await props.params;
    if (!handle.startsWith("@")) return RoomPage({ ...props, params: Promise.resolve(legacyRoomParams(handle)) });
    const profile = await loadProfile(props);
    const rooms = await getPublicRoomsForProfile(profile.user_id, profile.username);

    return (
        <Shell title={profile.display_name} size="xlarge" showHeader={false} className="flex flex-col gap-4 px-4">
            <p className="font-mono">@{profile.username}</p>
            {profile.bio && <p className="whitespace-pre-wrap wrap-anywhere">{profile.bio}</p>}
            <section className="flex flex-col gap-4">
                <h2 className="text-xl font-bold">公開ルーム</h2>
                {rooms.length > 0
                    ? <RoomGrid rooms={rooms} savedIds={[]} editableRoomIds={new Set()} />
                    : <p className="opacity-50">公開ルームはありません。</p>}
            </section>
        </Shell>
    );
}
