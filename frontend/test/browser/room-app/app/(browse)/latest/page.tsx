import RoomList from "@/components/rooms/RoomList";
import { rooms, viewer } from "../../../room-list";

export default function List() {
    return (
        <RoomList
            publicRooms={rooms}
            myRooms={rooms}
            currentUser={viewer}
            initialView="latest"
            initialSavedRoomIds={[]}
            deferViewer
        />
    );
}
