import RoomList from "@/components/rooms/RoomList";

const viewer = { id: "fixture", email: null, displayName: null };

export default function Saved() {
    return (
        <RoomList
            publicRooms={[]}
            myRooms={[]}
            currentUser={viewer}
            initialView="saved"
            initialSavedRoomIds={[]}
        />
    );
}
