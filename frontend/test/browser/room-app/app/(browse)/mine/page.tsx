import RoomList from "@/components/rooms/RoomList";

import { rooms, viewer } from "../../../room-list";

export default function Mine() {
    return (
        <RoomList
            publicRooms={[]}
            myRooms={rooms}
            currentUser={viewer}
            initialView="mine"
            initialSavedRoomIds={[]}
        />
    );
}
