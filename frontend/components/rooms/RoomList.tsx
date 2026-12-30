"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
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
import type { RoomListSelection } from "@/lib/room/list-return";
import {
    applyRoomSearch,
    parseRankedRoomIds,
    usesSemanticRoomSearch,
} from "@/lib/room/list-search";
import ProfileHeader from "@/components/profile/ProfileHeader";
import { getProfileMorphKey } from "@/lib/room/urls";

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
    const pathname = usePathname();
    const listVisit = useRef<symbol | null>(null);
    useLayoutEffect(() => {
        listVisit.current = Symbol();
        return () => {
            listVisit.current = null;
        };
    }, [pathname]);
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState("");
    const view = initialView;
    const navigation = useRoomNavigation();
    const [keyword, setKeyword] = useState(
        () => returnSelection?.keyword ?? "",
    );
    const semanticSearch = usesSemanticRoomSearch(view);
    const [rankedIds, setRankedIds] = useState<string[] | null>(
        () => returnSelection?.rankedIds ?? null,
    );
    const [fallbackQuery, setFallbackQuery] = useState(
        () => returnSelection?.fallbackQuery ?? "",
    );
    const [searching, setSearching] = useState(false);
    const activeSearch = useRef<AbortController | null>(null);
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
        let reportFailure = true;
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
                // Expected client failures and server-reported diagnostics are not duplicate incidents.
                reportFailure = response.status >= 500 && !result?.code;
                throw new Error(
                    result?.error || "セットのAI検索に失敗しました。",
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
                const ids = parseRankedRoomIds(result);
                if (ids === null) {
                    throw new Error("セットのAI検索の応答形式が不正です。");
                }
                setFallbackQuery("");
                setRankedIds(ids);
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                if (reportFailure)
                    reportClientIncident(
                        "room.semantic_search_request",
                        error,
                        true,
                        { outcome: "degraded", fallback: "keyword_search" },
                    );
                setRankedIds(null);
                setFallbackQuery(query);
            }
        } finally {
            if (!controller.signal.aborted) setSearching(false);
        }
    };
    const deferredKeyword = useDeferredValue(keyword);
    const { snapshot, authEpoch, ensureLoaded, reconcile, toggleSaved } =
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

    // Server props are safe for the initial hydration only. After a local or
    // external auth change they may belong to the previous account.
    const useServerViewer =
        !deferViewer && authEpoch === 0 && snapshot.status === "idle";
    const currentUser = useServerViewer
        ? initialCurrentUser
        : snapshot.currentUser;
    const currentUserId = currentUser?.id ?? null;
    const refreshedSavedViewer = useRef<string | null>(null);
    useEffect(() => {
        // The viewer endpoint verifies identity and IDs, not saved set summaries.
        // Refresh the server props only after the replacement account is verified;
        // the identity guard below continues to hide the previous account meanwhile.
        if (
            view !== "saved" ||
            authEpoch === 0 ||
            snapshot.status !== "ready" ||
            !currentUserId ||
            currentUserId === initialCurrentUser?.id
        )
            return;
        const key = `${authEpoch}:${currentUserId}`;
        if (refreshedSavedViewer.current === key) return;
        refreshedSavedViewer.current = key;
        router.refresh();
    }, [
        view,
        authEpoch,
        snapshot.status,
        currentUserId,
        initialCurrentUser?.id,
        router,
    ]);
    const isOwnProfile = Boolean(
        profile?.ownerId && profile.ownerId === currentUserId,
    );
    useEffect(() => {
        if (
            !isOwnProfile ||
            !profile ||
            !currentUser ||
            currentUser.username === profile.username
        )
            return;
        reconcile({
            currentUser: { ...currentUser, username: profile.username },
            ownedRoomIds: snapshot.ownedRoomIds,
            savedRoomIds: null,
        });
    }, [currentUser, isOwnProfile, profile, reconcile, snapshot.ownedRoomIds]);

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
    const viewerLoading = snapshot.status === "idle" && !useServerViewer;
    const viewerError = snapshot.status === "error";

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
            return applyRoomSearch(roomsInView, "", rankedIds);
        }
        return applyRoomSearch(
            roomsInView,
            semanticSearch ? fallbackQuery : deferredKeyword,
            null,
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

    const searchSelectionRef = useRef({
        keyword: deferredKeyword,
        rankedIds,
        fallbackQuery,
    });
    useLayoutEffect(() => {
        searchSelectionRef.current = {
            keyword: deferredKeyword,
            rankedIds,
            fallbackQuery,
        };
    }, [deferredKeyword, rankedIds, fallbackQuery]);

    const onRoomNavigate = (room: Room) => {
        navigation?.rememberSelection({
            roomId: room.id,
            keyword: deferredKeyword,
            rankedIds,
            fallbackQuery,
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
            reportClientIncident("room.save_request", error);
        }
    };

    const addRoom = async () => {
        if (creating || viewerLoading || viewerError) return;
        if (!currentUser) {
            startNavigationProgress();
            router.push(getSignInUrl());
            return;
        }

        const visit = listVisit.current;
        const sourcePath = window.location.pathname;
        const isCurrentVisit = () =>
            visit !== null &&
            listVisit.current === visit &&
            window.location.pathname === sourcePath;
        setCreating(true);
        setCreateError("");
        try {
            const editor = await createNewRoom();
            // Creation may finish after the user has left this list. Keep the
            // created set, but do not redirect or overwrite another list visit.
            if (!isCurrentVisit()) return;
            if (!editor)
                throw new Error("Room creation returned no editor URL");
            startNavigationProgress();
            navigation?.rememberSelection({
                ...searchSelectionRef.current,
                scrollTop: window.scrollY,
            });
            if (!navigation?.navigate(editor, "push")) router.push(editor);
        } catch (error) {
            if (!isCurrentVisit()) return;
            posthog.capture("room_creation_failed");
            reportClientIncident("room.create_request", error);
            setCreateError(
                "セットを作成できませんでした。もう一度お試しください。",
            );
            setCreating(false);
        }
    };

    return (
        <Shell
            size="xlarge"
            morphTarget={profile ? getProfileMorphKey(profile.username) : false}
            morphTargetKind="profile"
        >
            {profile && (
                <ProfileHeader
                    profile={profile}
                    ownerId={isOwnProfile ? profile.ownerId : undefined}
                />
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
                        label="セットを検索"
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
                            aria-label="セットを検索"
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
                        aria-label="セットを新規作成"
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
                            ? "公開セットはありません。"
                            : "セットが見つかりません。"}
                    </div>
                )}
            </div>
        </Shell>
    );
}
