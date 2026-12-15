import assert from "node:assert/strict";
import { test } from "node:test";
import type { Room } from "../type/index";
import {
    applyRoomSearch,
    parseRankedRoomIds,
    searchRoomsForView,
} from "../lib/room/list-search";
import { getEditableRoomIds, selectRoomsForView } from "../lib/room/list-view";
import { getRoomListNavigationItems } from "../lib/room/list-navigation";
import { roomListRenderCount } from "../lib/room/list-return";

const otherPublic: Room = {
    id: "public-other",
    title: "Other's public room",
    visibility: "public",
    updatedAt: "2026-11-02T00:00:00Z",
};
const myPublic: Room = {
    id: "public-mine",
    title: "My public room",
    visibility: "public",
    updatedAt: "2026-11-01T00:00:00Z",
};
const myPrivate: Room = {
    id: "private-mine",
    title: "My private room",
    visibility: "private",
    userId: "authenticated-user",
    updatedAt: "2026-11-03T00:00:00Z",
};
const otherUnlisted: Room = {
    id: "unlisted-other",
    title: "Other's unlisted room",
    visibility: "unlisted",
};

function select(view: "recommended" | "latest" | "mine" | "saved") {
    return selectRoomsForView({
        view,
        publicRooms: [otherPublic, myPublic, otherUnlisted],
        myRooms: [myPublic, myPrivate],
        savedRoomIds: [
            "public-other",
            "private-mine",
            "unlisted-other",
            "private-other",
        ],
        savedRooms: [
            otherPublic,
            myPrivate,
            otherUnlisted,
            {
                id: "private-other",
                visibility: "private",
                userId: "other-user",
            },
        ],
        currentUserId: "authenticated-user",
    });
}

test("recommended preserves public ranking and does not reveal private or unlisted rooms", () => {
    assert.deepEqual(
        select("recommended").map(({ id }) => id),
        ["public-other", "public-mine"],
    );
});

test("mine includes all owned visibility levels, newest first", () => {
    assert.deepEqual(
        select("mine").map(({ id }) => id),
        ["private-mine", "public-mine"],
    );
});

test("saved includes unlisted and own private rooms but excludes other private rooms", () => {
    assert.deepEqual(
        select("saved").map(({ id }) => id),
        ["public-other", "private-mine", "unlisted-other"],
    );
});

test("own version of a room overrides public summary and retains ownership", () => {
    const result = selectRoomsForView({
        view: "recommended",
        publicRooms: [myPublic],
        myRooms: [{ ...myPublic, title: "Edited", userId: undefined }],
        savedRoomIds: [],
        currentUserId: "authenticated-user",
    });
    assert.equal(result[0].title, "Edited");
    assert.equal(result[0].userId, "authenticated-user");
});

test("guest never gains access from saved IDs alone", () => {
    const result = selectRoomsForView({
        view: "saved",
        publicRooms: [otherPublic],
        myRooms: [],
        savedRoomIds: ["private-mine", "public-other"],
        savedRooms: [otherPublic, myPrivate],
        currentUserId: null,
    });
    assert.deepEqual(
        result.map(({ id }) => id),
        [],
    );
});

test("saved ignores stale public feed and unsaved summaries", () => {
    const result = selectRoomsForView({
        view: "saved",
        publicRooms: [otherPublic],
        myRooms: [myPrivate],
        savedRoomIds: [otherPublic.id],
        savedRooms: [
            { ...otherPublic, visibility: "private", userId: "other-user" },
            otherUnlisted,
        ],
        currentUserId: "authenticated-user",
    });
    assert.deepEqual(result, []);
});

test("latest sorts public rooms by creation date, not update date or recommendation rank", () => {
    const result = selectRoomsForView({
        view: "latest",
        publicRooms: [
            {
                ...otherPublic,
                createdAt: "2026-11-01T00:00:00Z",
                updatedAt: "2026-11-14T00:00:00Z",
            },
            {
                ...myPublic,
                createdAt: "2026-11-13T00:00:00Z",
                updatedAt: "2026-11-02T00:00:00Z",
            },
            { ...otherUnlisted, createdAt: "2026-11-14T00:00:00Z" },
        ],
        myRooms: [myPrivate],
        savedRoomIds: [],
        currentUserId: "authenticated-user",
    });
    assert.deepEqual(
        result.map(({ id }) => id),
        ["public-mine", "public-other"],
    );
});

test("guests can browse latest public rooms without exposing private or unlisted rooms", () => {
    const result = selectRoomsForView({
        view: "latest",
        publicRooms: [
            { ...myPublic, createdAt: "2026-11-12T00:00:00Z" },
            { ...otherUnlisted, createdAt: "2026-11-14T00:00:00Z" },
            { ...otherPublic, createdAt: "2026-11-13T00:00:00Z" },
        ],
        myRooms: [],
        savedRoomIds: [],
        currentUserId: null,
    });
    assert.deepEqual(
        result.map(({ id }) => id),
        ["public-other", "public-mine"],
    );
});

test("edit action is available only for the signed-in creator, including in latest", () => {
    const myRooms: Room[] = [
        { ...myPublic, userId: "authenticated-user" },
        { ...myPrivate, userId: "authenticated-user" },
        { ...otherPublic, userId: "another-user" },
        { id: "missing-owner" },
    ];
    const editable = getEditableRoomIds(myRooms, "authenticated-user");

    assert.deepEqual([...editable].sort(), ["private-mine", "public-mine"]);
    assert.equal(editable.has("public-other"), false);
    assert.equal(editable.has("missing-owner"), false);
    // Public latest listings have no userId; owned room IDs still allow editing.
    assert.equal(
        select("latest").find((room) => room.id === "public-mine")?.userId,
        undefined,
    );
    assert.equal(editable.has("public-mine"), true);
    assert.deepEqual([...getEditableRoomIds(myRooms, null)], []);
});

test("minimal owner ID records preserve public details and edit ownership", () => {
    const rooms = selectRoomsForView({
        view: "recommended",
        publicRooms: [{ ...otherPublic, title: "Original" }],
        myRooms: [{ id: "public-other", userId: "authenticated-user" }],
        savedRoomIds: [],
        currentUserId: "authenticated-user",
    });
    assert.equal(rooms[0].title, "Original");
    assert.equal(rooms[0].visibility, "public");
    assert.equal(rooms[0].userId, "authenticated-user");
    assert.equal(
        getEditableRoomIds(
            [{ id: "public-other", userId: "authenticated-user" }],
            "authenticated-user",
        ).has("public-other"),
        true,
    );
});

test("sidebar and page titles share identical guest and signed-in navigation", () => {
    const guest = getRoomListNavigationItems(false);
    const signedIn = getRoomListNavigationItems(true);

    assert.deepEqual(
        guest.map((item) => [item.value, item.label, item.url, item.iconName]),
        [
            ["recommended", "おすすめ", "/", "wandSparkles"],
            ["latest", "最新", "/latest", "clock"],
        ],
    );
    assert.deepEqual(
        signedIn.map((item) => [
            item.value,
            item.label,
            item.url,
            item.iconName,
        ]),
        [
            ["recommended", "おすすめ", "/", "wandSparkles"],
            ["latest", "最新", "/latest", "clock"],
            ["mine", "プロフィール", "/mine", "user"],
            ["saved", "保存済み", "/saved", "bookmark"],
        ],
    );
    assert.equal(
        getRoomListNavigationItems(false).some((item) => item.value === "mine"),
        false,
    );
    assert.equal(
        getRoomListNavigationItems(true).find((item) => item.value === "mine")
            ?.label,
        "プロフィール",
    );
});

test("room grid renders the selected page and one page of scroll runway", () => {
    const ids = Array.from({ length: 80 }, (_, i) => String(i));
    assert.equal(roomListRenderCount(ids, "0", 24), 48);
    assert.equal(roomListRenderCount(ids, "23", 24), 48);
    assert.equal(roomListRenderCount(ids, "24", 24), 72);
    assert.equal(roomListRenderCount(ids, "79", 24), 120);
    assert.equal(roomListRenderCount(ids, "missing", 24), 24);
});

test("public search applies authorized ranked IDs before pagination", async () => {
    const rooms = select("recommended");
    let calls = 0;
    const ids = [
        "private-mine",
        "public-mine",
        "public-other",
        "unlisted-other",
    ];
    const result = await searchRoomsForView(
        "recommended",
        rooms,
        "  public  ",
        async (query) => {
            calls++;
            assert.equal(query, "public");
            return ids;
        },
    );
    assert.equal(calls, 1);
    assert.deepEqual(result, applyRoomSearch(rooms, "", ids));
    assert.deepEqual(
        result.map((room) => room.id),
        ["public-mine", "public-other"],
    );
    assert.equal(result.slice(1, 2)[0].id, "public-other");
});

test("public ranking helper falls back to keyword search when ranking is unavailable", async () => {
    const rooms = select("recommended");
    assert.deepEqual(
        await searchRoomsForView(
            "recommended",
            rooms,
            "other",
            async () => null,
        ),
        applyRoomSearch(rooms, "other", null),
    );
    assert.deepEqual(parseRankedRoomIds({ ids: [] }), []);
    assert.equal(parseRankedRoomIds({ mode: "keyword" }), null);
    assert.equal(parseRankedRoomIds({ ids: [123] }), null);
});

test("blank, owned, and saved searches do not invoke AI or consume its quota", async () => {
    const unexpectedSearch = async () => {
        throw new Error("unexpected AI search");
    };
    const rooms = select("recommended");
    assert.deepEqual(
        await searchRoomsForView("recommended", rooms, "  ", unexpectedSearch),
        rooms,
    );
    for (const view of ["mine", "saved"] as const) {
        const visible = select(view);
        assert.deepEqual(
            await searchRoomsForView(
                view,
                visible,
                "private",
                unexpectedSearch,
            ),
            applyRoomSearch(visible, "private", null),
        );
    }
});
