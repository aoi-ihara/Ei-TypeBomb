import Button from "@/components/ui/Button";
import { getProfileMorphKey, getProfilePath } from "@/lib/room/urls";

export default function RoomAuthorLink({ username }: { username: string }) {
    return (
        <Button
            variant="text"
            font="mono"
            href={getProfilePath(username)}
            navigation="pop"
            navigationScope="root"
            navigationTransition="morph"
            navigationMorphKey={getProfileMorphKey(username)}
            className="self-start underline"
        >
            @{username}
        </Button>
    );
}
