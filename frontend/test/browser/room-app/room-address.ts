const profiledRooms = new Set(["room-10", "room-20", "room-45", "room-63"]);

export function fixtureRoomAddress(id: string) {
    return {
        id,
        ownerUsername: profiledRooms.has(id) ? "fixture_owner.test" : undefined,
    };
}
