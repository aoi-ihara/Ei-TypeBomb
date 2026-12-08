"use client";

import {
    useDeferredValue,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { Room } from "@/type";
import RoomGrid from "@/components/rooms/RoomGrid";
import Button from "@/components/ui/Button";
import { createNewRoom } from "@/lib/room/create";
import { getSignInUrl } from "@/lib/auth/sign-in-url";
import posthog from "posthog-js";
import Shell from "@/components/layout/Shell";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";
import Input from "@/components/ui/Input";
import { View } from "@/type";
import { getEditableRoomIds, selectRoomsForView } from "@/lib/room/list-view";
import {
    useRoomListViewer,
    type FeedCurrentUser,
} from "@/components/rooms/RoomListViewerProvider";
import { getRoomListNavigationItems } from "@/lib/room/list-navigation";
import type { RoomListSelection } from "@/lib/room/list-return";
import { rankKeywordRooms } from "@/lib/room/exam-search";
import Collapsible from "../ui/Collapsible";

const EMPTY_SAVED_ROOM_IDS: string[] = [];

type Props = {
    publicRooms: Room[];
    myRooms: Room[];
    savedRooms?: Room[];
    initialView: View;
    currentUser: FeedCurrentUser | null;
    initialSavedRoomIds: string[] | null;
    /** Public ISR pages hydrate account-only controls from a private endpoint. */
    deferViewer?: boolean;
    profile?: {
        username: string;
        displayName: string;
        bio: string;
        ownerId?: string;
        rooms: Room[];
    };
};

export default function RoomList(props: Props) {
    const pathname = usePathname();
    const navigation = useRoomNavigation();
    const selection = pathname ? navigation?.listReturn(pathname) : undefined;
    return (
        <RoomListContent
            key={
                (props.profile?.username ?? props.initialView) +
                ":" +
                (selection?.keyword ?? "")
            }
            {...props}
            returnSelection={selection}
        />
    );
}

function RoomListContent({
    publicRooms,
    myRooms: initialMyRooms,
    savedRooms: initialSavedRooms,
    initialView,
    currentUser: initialCurrentUser,
    initialSavedRoomIds,
    deferViewer = false,
    profile,
    returnSelection,
}: Props & { returnSelection?: RoomListSelection }) {
    const router = useRouter();
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState("");
    const view = initialView;
    const navigation = useRoomNavigation();
    const [keyword, setKeyword] = useState(
        () => returnSelection?.keyword ?? "",
    );
    const semanticSearch = view === "recommended" || view === "latest";
    const [rankedIds, setRankedIds] = useState<string[] | null>(null);
    const [fallbackQuery, setFallbackQuery] = useState("");
    const [searching, setSearching] = useState(false);
    const activeSearch = useRef<AbortController | null>(null);
    const [showApplyButton, setShowApplyButton] = useState(false);
    useEffect(() => () => activeSearch.current?.abort(), []);

    const search = async () => {
        activeSearch.current?.abort();
        const query = keyword.trim();
        if (!query) {
            setRankedIds(null);
            setFallbackQuery("");
            setSearching(false);
            return;
        }
        const controller = new AbortController();
        activeSearch.current = controller;
        setSearching(true);
        try {
            const response = await fetch("/api/room-search", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ query }),
                signal: controller.signal,
                cache: "no-store",
            });
            const result = await response.json();
            if (controller.signal.aborted) return;
            if (!response.ok) {
                throw new Error(
                    result?.error || "ルームのAI検索に失敗しました。",
                    {
                        cause: {
                            status: response.status,
                            code: result?.code,
                            requestId: result?.requestId,
                        },
                    },
                );
            }
            if (result?.mode === "keyword") {
                console.info("[room-search] キーワード検索に切り替えました。", {
                    retryAfterSeconds: result.retryAfter,
                });
                setRankedIds(null);
                setFallbackQuery(query);
            } else {
                if (
                    !Array.isArray(result?.ids) ||
                    !result.ids.every((id: unknown) => typeof id === "string")
                ) {
                    throw new Error("ルームのAI検索の応答形式が不正です。");
                }
                setFallbackQuery("");
                setRankedIds(result.ids);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                console.warn(
                    "[room-search] AI検索に失敗したため、キーワード検索に切り替えました。",
                    error,
                );
                setRankedIds(null);
                setFallbackQuery(query);
            }
        } finally {
            if (!controller.signal.aborted) setSearching(false);
        }
    };
    // Keep typing responsive even when many rooms match the search.
    const deferredKeyword = useDeferredValue(keyword);
    const { snapshot, ensureLoaded, reconcile, toggleSaved } =
        useRoomListViewer();

    useEffect(() => {
        if (deferViewer) {
            ensureLoaded();
        } else {
            reconcile({
                currentUser: initialCurrentUser,
                ownedRoomIds: initialMyRooms.map(({ id }) => id),
                savedRoomIds: initialSavedRoomIds,
            });
        }
    }, [
        deferViewer,
        ensureLoaded,
        reconcile,
        initialCurrentUser,
        initialMyRooms,
        initialSavedRoomIds,
    ]);

    const useServerViewer = !deferViewer && snapshot.status === "idle";
    const currentUser = useServerViewer
        ? initialCurrentUser
        : snapshot.currentUser;
    const currentUserId = currentUser?.id ?? null;
    const isOwnProfile = Boolean(
        profile?.ownerId && profile.ownerId === currentUserId,
    );
    const myRooms = useMemo(() => {
        if (!currentUser) return [];
        if (!deferViewer && currentUser.id === initialCurrentUser?.id)
            return initialMyRooms;
        return snapshot.ownedRoomIds.map((id) => ({
            id,
            userId: currentUser.id,
        }));
    }, [
        currentUser,
        deferViewer,
        initialCurrentUser,
        initialMyRooms,
        snapshot.ownedRoomIds,
    ]);
    const savedRoomIds = useServerViewer
        ? (initialSavedRoomIds ?? EMPTY_SAVED_ROOM_IDS)
        : snapshot.savedRoomIds;
    const viewerLoading = deferViewer && snapshot.status === "idle";
    const viewerError = deferViewer && snapshot.status === "error";

    const navigationItems = getRoomListNavigationItems(!!currentUser);

    const roomsInView = useMemo(() => {
        if (profile) {
            return isOwnProfile
                ? profile.rooms
                : profile.rooms.filter((room) => room.visibility === "public");
        }
        return selectRoomsForView({
            view,
            publicRooms,
            myRooms,
            savedRoomIds,
            savedRooms:
                currentUserId === initialCurrentUser?.id
                    ? initialSavedRooms
                    : [],
            currentUserId,
        });
    }, [
        view,
        publicRooms,
        myRooms,
        savedRoomIds,
        initialSavedRooms,
        currentUserId,
        initialCurrentUser?.id,
        profile,
        isOwnProfile,
    ]);

    const editableRoomIds = useMemo(
        () => getEditableRoomIds(myRooms, currentUser?.id ?? null),
        [myRooms, currentUser?.id],
    );

    const filteredRooms = useMemo(() => {
        if (semanticSearch && !fallbackQuery) {
            if (!rankedIds) return roomsInView;
            const byId = new Map(roomsInView.map((room) => [room.id, room]));
            return rankedIds.flatMap((id) => byId.get(id) ?? []);
        }
        return rankKeywordRooms(
            semanticSearch ? fallbackQuery : deferredKeyword,
            roomsInView,
        );
    }, [
        roomsInView,
        deferredKeyword,
        semanticSearch,
        rankedIds,
        fallbackQuery,
    ]);

    const listReady =
        !returnSelection || (!viewerLoading && deferredKeyword === keyword);
    useLayoutEffect(() => {
        if (listReady) navigation?.listReady();
    }, [listReady, navigation]);

    const onRoomNavigate = (room: Room) => {
        navigation?.rememberSelection({
            roomId: room.id,
            keyword: deferredKeyword,
            scrollTop: window.scrollY,
        });
    };

    const toggleSavedRoomState = async (roomId: string) => {
        if (!currentUser) return;

        try {
            const result = await toggleSaved(currentUser.id, roomId);
            if (!result) return;
            if (result.error) {
                console.error(result.error);
                return;
            }
            posthog.capture("room_saved_toggled", {
                room_id: roomId,
                saved: result.saved,
            });
        } catch (error) {
            console.error("Failed to update saved room", error);
        }
    };

    const addRoom = async () => {
        if (creating || viewerLoading || viewerError) return;
        if (!currentUser) {
            startNavigationProgress();
            router.push(getSignInUrl());
            return;
        }

        setCreating(true);
        setCreateError("");
        try {
            const editor = await createNewRoom();
            if (!editor)
                throw new Error("Room creation returned no editor URL");
            startNavigationProgress();
            navigation?.rememberSelection({
                keyword: deferredKeyword,
                scrollTop: window.scrollY,
            });
            if (!navigation?.navigate(editor, "push")) router.push(editor);
        } catch (error) {
            posthog.capture("room_creation_failed");
            console.error("Failed to create room:", error);
            setCreateError(
                "ルームを作成できませんでした。もう一度お試しください。",
            );
            setCreating(false);
        }
    };

    const viewTitle =
        navigationItems.find((item) => item.value === view)?.label ??
        "おすすめ";

    return (
        <Shell size="xlarge">
            {profile && (
                <div className="flex w-full flex-col">
                    <input
                        className="text-2xl font-bold outline-none mb-4"
                        value={profile?.displayName ?? viewTitle}
                        placeholder="表示名"
                        data-cursor="text"
                    />
                    <div className="font-mono text-xl flex mb-4 items-center">
                        @
                        <input
                            className="text-xl outline-none"
                            value={profile.username}
                            placeholder="ユーザー名"
                            data-cursor="text"
                        />
                    </div>
                    <Collapsible
                        open={showApplyButton}
                        className={`flex z-2 ${showApplyButton ? "mb-4" : "scale-y-0 py-0 opacity-0 blur-md pointer-events-none"} flex-col gap-4 origin-top ease-etb transition-all duration-(--duration-etb)`}
                        childrenClassName="flex flex-col gap-4 items-center"
                    >
                        <Button className="w-full" iconName="check">
                            変更を適応
                        </Button>
                    </Collapsible>
                    {profile.bio && (
                        <textarea
                            className="outline-none resize-none field-sizing-content"
                            value={profile.bio}
                            placeholder="自己紹介"
                            data-cursor="text"
                        />
                    )}
                </div>
            )}
            <div className="flex w-full items-center justify-between gap-4">
                <form
                    className="flex min-w-0 flex-1 items-center gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (semanticSearch) void search();
                    }}
                >
                    <Input
                        value={keyword}
                        label="ルームを検索"
                        autoComplete="off"
                        onChange={(event) => {
                            setKeyword(event.target.value);
                            if (!event.target.value.trim()) {
                                activeSearch.current?.abort();
                                setSearching(false);
                                setRankedIds(null);
                                setFallbackQuery("");
                            }
                        }}
                    />
                    {semanticSearch && (
                        <Button
                            disabled={!keyword}
                            type="submit"
                            variant="primary"
                            loading={searching}
                            iconName="search"
                            className="shrink-0"
                            padding="large"
                        />
                    )}
                </form>
                {(!profile || isOwnProfile) && (
                    <Button
                        onClick={addRoom}
                        loading={creating}
                        disabled={viewerLoading || viewerError}
                        padding="large"
                        iconName="plus"
                        className="w-fit shrink-0"
                    >
                        {!semanticSearch && "新規作成"}
                    </Button>
                )}
            </div>

            {createError && (
                <p className="text-red-500" role="alert">
                    {createError}
                </p>
            )}

            <div
                data-room-list={listReady ? "ready" : "pending"}
                className="w-full flex flex-col items-center"
            >
                {filteredRooms.length > 0 ? (
                    <RoomGrid
                        key={
                            semanticSearch ? view : view + ":" + deferredKeyword
                        }
                        rooms={filteredRooms}
                        restoreRoomId={returnSelection?.roomId}
                        onRoomNavigate={onRoomNavigate}
                        savedIds={savedRoomIds}
                        editableRoomIds={editableRoomIds}
                        onToggleSaved={
                            currentUser ? toggleSavedRoomState : undefined
                        }
                    />
                ) : (
                    <div className="italic opacity-50" data-cursor="text">
                        {profile && !isOwnProfile && !deferredKeyword.trim()
                            ? "公開ルームはありません。"
                            : "ルームが見つかりません。"}
                    </div>
                )}
            </div>
        </Shell>
    );
}
