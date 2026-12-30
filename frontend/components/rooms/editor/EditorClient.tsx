"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import { getRoomPath, getRoomSubroute } from "@/lib/room/urls";

import {
    promptLengthError,
    answerLengthError,
} from "@/lib/room/item-limits.mjs";

import {
    DndContext,
    PointerSensor,
    type Modifier,
    closestCenter,
    useSensor,
    useSensors,
    DragEndEvent,
} from "@dnd-kit/core";
import {
    SortableContext,
    useSortable,
    verticalListSortingStrategy,
    arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState, useEffect, useRef, useCallback } from "react";
import { getRoomFromId } from "@/lib/room/get";
import {
    rebaseEditorSnapshot,
    sameEditorSnapshot,
    snapshotFromRoom,
    type EditorSnapshot,
} from "@/lib/room/editor-rebase";
import { validRoomUpdate } from "@/lib/room/partial-update";
import { updateRoomFromId, type RoomUpdateResult } from "@/lib/room/update";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";
import { parseImportedWords, exportAnswerPairs } from "@/lib/room/importWords";
import type { LegacyWord, Room, RoomVisibility, TypedRecallItem } from "@/type";
import {
    DISABLABLE_FORMATS,
    orderedDisabledFormats,
} from "../../../../backend/shared/study-formats";
import { ANSWER_MODE_LABELS, answerModeFromFormat } from "@/lib/answer-mode";
import Toggle from "@/components/ui/Toggle";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import ApplyChanges from "@/components/ui/ApplyChanges";
import { useRouter } from "next/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import {
    validateExplanation,
    validateLink,
    validateTitle,
} from "@/lib/auth/validator";
import posthog from "posthog-js";
import Shell, { ShellBackButton } from "@/components/layout/Shell";
import { useEditorBack, useNavigation } from "@/components/layout/Navigation";
import Dialog from "@/components/ui/Dialog";
import { deleteRoom } from "@/lib/room/delete";
import Collapsible from "@/components/ui/Collapsible";
import { generateWordsAction, getGeminiUsageAction } from "@/lib/AI/actions";
import {
    MAX_GENERATION_THEME_LENGTH,
    validateGenerationTheme,
} from "@/lib/AI/generation-limits.mjs";
import Picker from "@/components/ui/Picker";
import Selection from "@/components/ui/Selection";

const VISIBILITY_OPTIONS: RoomVisibility[] = ["public", "unlisted", "private"];

function EditorError({ message }: { message?: string | null }) {
    return message ? (
        <div className="w-full text-red-500" data-cursor="text" role="alert">
            {message}
        </div>
    ) : null;
}

function SortableItem({
    id,
    children,
}: {
    id: string;
    children: React.ReactNode;
}) {
    const { attributes, listeners, setNodeRef, transform, transition } =
        useSortable({ id });

    return (
        <div
            ref={setNodeRef}
            style={{
                transform: CSS.Transform.toString(transform),
                transition,
            }}
            className="button-group"
        >
            <div
                {...attributes}
                {...listeners}
                className="cursor-grab active:cursor-grabbing flex items-center px-2 select-none"
            >
                ☰
            </div>
            {children}
        </div>
    );
}

export default function EditorClient({ initialRoom }: { initialRoom: Room }) {
    const router = useRouter();
    const editorBack = useEditorBack();
    const roomNavigation = useRoomNavigation();
    const navigate = useNavigation("root");
    const [roomExplanation, setRoomExplanation] = useState(
        initialRoom.explanation ?? "",
    );
    const [roomTitle, setRoomTitle] = useState(initialRoom.title ?? "");
    const [roomVisibility, setRoomVisibility] = useState<RoomVisibility>(
        initialRoom.visibility ?? "unlisted",
    );
    const [gameDuration, setGameDuration] = useState(
        initialRoom.gameDuration ?? 20,
    );
    const [bombCount, setBombCount] = useState<number | null>(
        initialRoom.bombCount ?? null,
    );
    const [disabledFormats, setDisabledFormats] = useState(() =>
        orderedDisabledFormats(initialRoom.disabledFormats),
    );
    const [maxPlayers, setMaxPlayers] = useState<string>(
        initialRoom.maxPlayers?.toString() ?? "2",
    );
    const roomId = initialRoom.id;
    const ownerUsername = initialRoom.ownerUsername;
    const openedLink = initialRoom.link ?? roomId;
    const [items, setItems] = useState<TypedRecallItem[] | null>(
        () => snapshotFromRoom(initialRoom).items,
    );
    const [roomLink, setRoomLink] = useState(
        initialRoom.link ?? initialRoom.id,
    );
    const [isApplyingLink, setIsApplyingLink] = useState(false);
    const [showDeleteDialog, setShowDeleteDialog] = useState(false);
    const [isDeletingRoom, setIsDeletingRoom] = useState(false);
    const [deleteError, setDeleteError] = useState("");
    const [showImportDialog, setShowImportDialog] = useState(false);
    const [importData, setImportData] = useState("");
    const [importError, setImportError] = useState("");
    const [showImportInput, setShowImportInput] = useState(false);
    const [showVisibilitySettings, setShowVisibilitySettings] = useState(false);
    const [showStudyFormats, setShowStudyFormats] = useState(false);

    const [newPassword, setNewPassword] = useState("");
    const [visibilitySelection, setVisibilitySelection] =
        useState<RoomVisibility>(initialRoom.visibility ?? "unlisted");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [hasPassword, setHasPassword] = useState(
        initialRoom.hasPassword === true,
    );
    const [passwordEnabled, setPasswordEnabled] = useState(
        initialRoom.hasPassword === true,
    );
    const canEditPassword =
        visibilitySelection === "private" && passwordEnabled;

    const [isExported, setIsExported] = useState(false);
    const [exportError, setExportError] = useState("");

    const [showGenerationInput, setShowGenerationInput] = useState(false);
    const [generationPrompt, setGenerationPrompt] = useState("");
    const [generatedWords, setGeneratedWords] = useState<LegacyWord[]>([]);
    const [isGenerating, setIsGenerating] = useState(false);
    const [generationError, setGenerationError] = useState("");
    const [isGeminiLimitReached, setIsGeminiLimitReached] = useState(false);
    const [isGeminiUsageLoading, setIsGeminiUsageLoading] = useState(true);

    const [visibilityError, setVisibilityError] = useState("");
    const [isUpdatingVisibilitySettings, setIsUpdatingVisibilitySettings] =
        useState(false);
    const [showPlayWarning, setShowPlayWarning] = useState(false);

    // Do not auto-save restored Next.js/bfcache state until it is checked against the DB.
    const isLoadedRef = useRef(false);
    const [editorReady, setEditorReady] = useState(false);
    const editVersionRef = useRef(initialRoom.editVersion ?? -1);
    const syncedSnapshotRef = useRef(snapshotFromRoom(initialRoom));
    const pendingLatestRoomRef = useRef<Room | null>(null);
    const refreshSequenceRef = useRef(0);
    const saveGenerationRef = useRef(0);
    const [editorSyncError, setEditorSyncError] = useState("");
    const [saveError, setSaveError] = useState("");
    const [linkSaveError, setLinkSaveError] = useState<{
        value: string;
        message: string;
    } | null>(null);
    const [syncRevision, setSyncRevision] = useState(0);
    const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
    const maxSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
    const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

    useEffect(() => {
        let cancelled = false;

        const loadGeminiUsage = async () => {
            try {
                const usage = await getGeminiUsageAction();
                if (!cancelled) {
                    setIsGeminiLimitReached(usage.remaining <= 0);
                }
            } catch (error) {
                reportClientIncident("ai.usage_request", error);
            } finally {
                if (!cancelled) setIsGeminiUsageLoading(false);
            }
        };

        loadGeminiUsage();

        return () => {
            cancelled = true;
        };
    }, []);

    const refreshGeminiUsage = async () => {
        try {
            const usage = await getGeminiUsageAction();
            setIsGeminiLimitReached(usage.remaining <= 0);
        } catch (error) {
            reportClientIncident("ai.usage_request", error);
        }
    };

    const roomDataRef = useRef({
        roomTitle,
        roomExplanation,
        maxPlayers,
        gameDuration,
        bombCount,
        disabledFormats,
        items,
        roomId,
        roomLink,
    });

    useEffect(() => {
        roomDataRef.current = {
            roomTitle,
            roomExplanation,
            maxPlayers,
            gameDuration,
            bombCount,
            disabledFormats,
            items,
            roomId,
            roomLink,
        };
    }, [
        roomTitle,
        roomExplanation,
        maxPlayers,
        gameDuration,
        bombCount,
        disabledFormats,
        items,
        roomId,
        roomLink,
    ]);

    const applyEditorSnapshot = useCallback((snapshot: EditorSnapshot) => {
        roomDataRef.current = snapshot;
        setRoomTitle(snapshot.roomTitle);
        setRoomExplanation(snapshot.roomExplanation);
        setMaxPlayers(snapshot.maxPlayers);
        setGameDuration(snapshot.gameDuration);
        setBombCount(snapshot.bombCount);
        setDisabledFormats(snapshot.disabledFormats);
        setItems(snapshot.items);
        setRoomLink(snapshot.roomLink);
    }, []);

    const applyLatestRoom = (room: Room) => {
        const latest = snapshotFromRoom(room);
        syncedSnapshotRef.current = latest;
        editVersionRef.current = room.editVersion ?? -1;
        pendingLatestRoomRef.current = null;
        setEditorSyncError("");
        setSaveError("");
        setLinkSaveError(null);
        setRoomVisibility(room.visibility ?? "unlisted");
        setHasPassword(room.hasPassword === true);
        applyEditorSnapshot(latest);
        isLoadedRef.current = true;
        setEditorReady(true);
    };

    const refreshRoomData = useCallback(async (): Promise<boolean> => {
        const refreshSequence = ++refreshSequenceRef.current;
        ++saveGenerationRef.current;
        isLoadedRef.current = false;
        setEditorReady(false);
        // A pending conflict snapshot belongs to the previous refresh only.
        pendingLatestRoomRef.current = null;

        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        if (maxSaveTimerRef.current) clearTimeout(maxSaveTimerRef.current);
        saveTimerRef.current = null;
        maxSaveTimerRef.current = null;

        try {
            // A server action makes a new DB request even after browser back/forward.
            const latest = await getRoomFromId(roomId);
            if (refreshSequence !== refreshSequenceRef.current) return false;
            if (!latest || latest.editVersion === undefined) {
                throw new Error("Could not read the latest room revision");
            }

            const latestSnapshot = snapshotFromRoom(latest);
            const merged = rebaseEditorSnapshot(
                syncedSnapshotRef.current,
                roomDataRef.current,
                latestSnapshot,
            );

            if (!merged) {
                // Do not discard locally edited data or overwrite a newer remote edit.
                pendingLatestRoomRef.current = latest;
                setEditorSyncError(
                    "別の場所で同じ項目が変更されました。保存を中断しています。",
                );
                return false;
            }

            syncedSnapshotRef.current = latestSnapshot;
            editVersionRef.current = latest.editVersion;
            pendingLatestRoomRef.current = null;
            setEditorSyncError("");
            setSaveError("");
            setLinkSaveError(null);
            setRoomVisibility(latest.visibility ?? "unlisted");
            setHasPassword(latest.hasPassword === true);
            applyEditorSnapshot(merged);
            isLoadedRef.current = true;
            setEditorReady(true);
            // Re-evaluate auto-save even if the user edited while the refresh
            // was pending and the merged field references did not change.
            setSyncRevision((revision) => revision + 1);
            return true;
        } catch (error) {
            if (refreshSequence !== refreshSequenceRef.current) return false;
            isLoadedRef.current = false;
            setEditorReady(false);
            reportClientIncident("room.editor_refresh", error);
            setEditorSyncError(
                "セットの最新情報を取得できませんでした。再読み込みしてください。",
            );
            return false;
        }
    }, [roomId, applyEditorSnapshot]);

    useEffect(() => {
        const refreshSequence = refreshSequenceRef;
        queueMicrotask(() => void refreshRoomData());
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) void refreshRoomData();
        };
        const onPopState = () => {
            // Also cover client-side history navigation where pageshow is not fired.
            if (getRoomSubroute(window.location.pathname) === "edit")
                void refreshRoomData();
        };
        window.addEventListener("pageshow", onPageShow);
        window.addEventListener("popstate", onPopState);
        return () => {
            ++refreshSequence.current;
            window.removeEventListener("pageshow", onPageShow);
            window.removeEventListener("popstate", onPopState);
        };
    }, [refreshRoomData]);

    const itemListRef = useRef<HTMLDivElement | null>(null);

    const restrictWordDrag: Modifier = ({ transform, activeNodeRect }) => {
        const list = itemListRef.current;

        if (!list || !activeNodeRect) {
            return { ...transform, x: 0 };
        }

        const rect = list.getBoundingClientRect();
        const minY = rect.top - activeNodeRect.top;
        const maxY = rect.bottom - activeNodeRect.bottom;

        return {
            ...transform,
            x: 0,
            y: Math.min(Math.max(transform.y, minY), maxY),
        };
    };

    const sensors = useSensors(useSensor(PointerSensor));

    const handleDragEnd = (event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id || !items) return;

        const oldIndex = items.findIndex((item) => item.id === active.id);
        const newIndex = items.findIndex((item) => item.id === over.id);

        setItems(arrayMove(items, oldIndex, newIndex));
    };

    const handleDeleteRoom = async () => {
        if (!roomId || isDeletingRoom) return;

        setIsDeletingRoom(true);
        setDeleteError("");

        try {
            const result = await deleteRoom(roomId);

            if (result) {
                setDeleteError(result);
                return;
            }
            startNavigationProgress();
            router.push("/mine");
        } catch (error) {
            reportClientIncident("room.delete_request", error);
            setDeleteError(
                "セットを削除できませんでした。もう一度お試しください。",
            );
        } finally {
            setIsDeletingRoom(false);
        }
    };

    const handleExportWords = async () => {
        setExportError("");
        try {
            const jsonData = exportAnswerPairs(items ?? []);
            await navigator.clipboard.writeText(jsonData);
            setIsExported(true);
            setTimeout(() => {
                setIsExported(false);
            }, 3000);
        } catch (error) {
            reportClientIncident("room.export", error);
            setExportError(
                error instanceof Error
                    ? error.message
                    : "JSONのエクスポートに失敗しました。",
            );
        }
    };

    const handleImportWords = async () => {
        setImportError("");

        if (!roomId || items === null) return;

        if (!importData.trim()) {
            setImportError("JSONまたはCSVデータを入力してください。");
            return;
        }

        let importedItems: TypedRecallItem[];

        try {
            importedItems = parseImportedWords(importData).map((word) => ({
                id: crypto.randomUUID(),
                type: "typed_recall",
                prompt: word.jp,
                answer: word.en,
            }));
        } catch (error) {
            setImportError(
                error instanceof Error
                    ? error.message
                    : "JSONまたはCSVの形式が正しくありません。",
            );
            return;
        }

        const newItems = [...importedItems, ...items];
        setItems(newItems);
        posthog.capture("items_imported", {
            room_id: roomId,
            visibility: roomVisibility,
            item_count: importedItems.length,
        });

        setImportData("");
        setShowImportInput(false);
    };

    const openVisibilitySettings = () => {
        setVisibilitySelection(roomVisibility);
        setPasswordEnabled(hasPassword);
        setNewPassword("");
        setConfirmPassword("");
        setVisibilityError("");
        setShowVisibilitySettings(true);
    };

    // A Server Action that revalidates paths can refresh the currently
    // mounted editor. Once its URL is stale, that refresh would return 404.
    // Rename writes (and later writes from that editor) therefore use a
    // same-origin JSON handler, while sharing the exact same server mutation.
    const persistRoom = useCallback(
        async (room: Room, version: number): Promise<RoomUpdateResult> => {
            if (
                room.link === undefined &&
                syncedSnapshotRef.current.roomLink === openedLink
            ) {
                return updateRoomFromId(room, version);
            }
            const response = await fetch("/api/room-update", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ room, expectedEditVersion: version }),
                cache: "no-store",
            });
            const result: RoomUpdateResult = await response.json();
            if (result.status === "saved") {
                roomNavigation?.rememberEditorRoomPath(
                    roomId,
                    getRoomPath({
                        id: roomId,
                        link: room.link ?? syncedSnapshotRef.current.roomLink,
                        ownerUsername,
                    }),
                );
            }
            return result;
        },
        [openedLink, ownerUsername, roomId, roomNavigation],
    );

    const handleVisibilityUpdate = async () => {
        if (isUpdatingVisibilitySettings) return;
        setVisibilityError("");

        if (!roomId) {
            setVisibilityError("セットを取得できませんでした。");
            return;
        }

        const shouldKeepPassword =
            canEditPassword && hasPassword && !newPassword && !confirmPassword;
        if (canEditPassword && !shouldKeepPassword) {
            if (!newPassword.trim()) {
                setVisibilityError("パスワードを入力してください。");
                return;
            }
            if (newPassword !== confirmPassword) {
                setVisibilityError("パスワードが一致しません。");
                return;
            }
        }

        const request: Room = {
            id: roomId,
            visibility: visibilitySelection,
            ...(shouldKeepPassword
                ? {}
                : { password: canEditPassword ? newPassword : null }),
        };

        setIsUpdatingVisibilitySettings(true);
        try {
            // Share the queue/version with auto-save to avoid conflicts with ourselves.
            const attempt = saveQueueRef.current.then(() =>
                isLoadedRef.current
                    ? persistRoom(request, editVersionRef.current)
                    : Promise.resolve({
                          status: "error" as const,
                          message: "最新情報の確認が必要です。",
                      }),
            );
            saveQueueRef.current = attempt.then(
                () => {},
                () => {},
            );
            const result = await attempt;

            if (result.status === "conflict") {
                if (await refreshRoomData()) {
                    setVisibilityError(
                        "ほかの場所で更新されました。内容を確認してもう一度保存してください。",
                    );
                } else {
                    setShowVisibilitySettings(false);
                }
                return;
            }

            if (result.status === "error") {
                setVisibilityError(result.message);
                return;
            }

            editVersionRef.current = result.editVersion;
            posthog.capture("room_visibility_changed", {
                room_id: roomId,
                visibility: visibilitySelection,
            });

            setRoomVisibility(visibilitySelection);
            setHasPassword(canEditPassword);
            setShowVisibilitySettings(false);
        } catch (error) {
            reportClientIncident("room.visibility_request", error);
            setVisibilityError(
                "公開設定を保存できませんでした。もう一度お試しください。",
            );
        } finally {
            setIsUpdatingVisibilitySettings(false);
        }
    };

    const saveRoomData = useCallback(
        (linkToApply?: string): Promise<boolean> => {
            const draft = roomDataRef.current;
            const generation = saveGenerationRef.current;
            const attempt = saveQueueRef.current.then(async () => {
                const baseline = syncedSnapshotRef.current;
                const snapshot = {
                    ...draft,
                    roomLink: linkToApply ?? baseline.roomLink,
                };
                const {
                    roomId,
                    roomTitle,
                    roomExplanation,
                    maxPlayers,
                    gameDuration,
                    bombCount,
                    disabledFormats,
                    items,
                    roomLink,
                } = snapshot;
                if (
                    !roomId ||
                    !items ||
                    !isLoadedRef.current ||
                    generation !== saveGenerationRef.current
                ) {
                    return false;
                }

                if (sameEditorSnapshot(snapshot, baseline)) return true;

                try {
                    const updatedRoom = validRoomUpdate({
                        id: roomId,
                        title: roomTitle,
                        explanation: roomExplanation,
                        maxPlayers: Number(maxPlayers),
                        gameDuration: Number(gameDuration),
                        bombCount,
                        disabledFormats,
                        items,
                        ...(roomLink !== baseline.roomLink
                            ? { link: roomLink }
                            : {}),
                    });
                    let persistedSnapshot = snapshotFromRoom({
                        title: baseline.roomTitle,
                        explanation: baseline.roomExplanation,
                        maxPlayers: Number(baseline.maxPlayers),
                        gameDuration: baseline.gameDuration,
                        bombCount: baseline.bombCount,
                        disabledFormats: baseline.disabledFormats,
                        items: baseline.items ?? [],
                        link: baseline.roomLink,
                        ...updatedRoom,
                    });
                    if (
                        linkToApply !== undefined &&
                        !sameEditorSnapshot(persistedSnapshot, snapshot)
                    ) {
                        setLinkSaveError({
                            value: linkToApply,
                            message:
                                "入力内容に保存できない項目があります。修正してからリンクを適用してください。",
                        });
                        return false;
                    }
                    if (sameEditorSnapshot(persistedSnapshot, baseline))
                        return true;

                    let result = await persistRoom(
                        updatedRoom,
                        editVersionRef.current,
                    );
                    if (
                        generation === saveGenerationRef.current &&
                        result.status === "error" &&
                        result.field === "link" &&
                        updatedRoom.link !== undefined
                    ) {
                        setLinkSaveError({
                            value: updatedRoom.link,
                            message: result.message,
                        });
                        // A rejected link can coexist with valid edits in the same draft.
                        delete updatedRoom.link;
                        persistedSnapshot = {
                            ...persistedSnapshot,
                            roomLink: baseline.roomLink,
                        };
                        if (sameEditorSnapshot(persistedSnapshot, baseline))
                            return false;
                        result = await persistRoom(
                            updatedRoom,
                            editVersionRef.current,
                        );
                    }

                    if (generation !== saveGenerationRef.current) {
                        if (result.status === "saved") void refreshRoomData();
                        return false;
                    }
                    if (result.status === "conflict") {
                        if (
                            (await refreshRoomData()) &&
                            linkToApply !== undefined
                        ) {
                            if (
                                syncedSnapshotRef.current.roomLink ===
                                linkToApply
                            )
                                return true;
                            setLinkSaveError({
                                value: linkToApply,
                                message:
                                    "ほかの場所で更新されました。内容を確認してもう一度保存してください。",
                            });
                        }
                        return false;
                    }
                    if (result.status === "error") {
                        setSaveError(result.message);
                        return false;
                    }

                    editVersionRef.current = result.editVersion;
                    syncedSnapshotRef.current = persistedSnapshot;
                    setSaveError("");
                    if (updatedRoom.link !== undefined) setLinkSaveError(null);
                    // Another edit may have happened while this save was in flight.
                    // Recheck the current form against the newly persisted baseline.
                    setSyncRevision((revision) => revision + 1);
                    return true;
                } catch (error) {
                    reportClientIncident("room.update_request", error);
                    if (generation === saveGenerationRef.current) {
                        // A rename can commit even when its response is lost.
                        if (
                            linkToApply !== undefined &&
                            (await refreshRoomData()) &&
                            syncedSnapshotRef.current.roomLink === linkToApply
                        ) {
                            return true;
                        }
                        setSaveError(
                            "セットを保存できませんでした。もう一度お試しください。",
                        );
                    }
                    return false;
                }
            });
            saveQueueRef.current = attempt.then(
                () => {},
                () => {},
            );
            return attempt;
        },
        [refreshRoomData, persistRoom],
    );

    const handleApplyLink = async () => {
        if (isApplyingLink || roomLink === openedLink || validateLink(roomLink))
            return;
        if (!isLoadedRef.current) {
            setLinkSaveError({
                value: roomLink,
                message: "セットの最新情報を確認してからお試しください。",
            });
            return;
        }

        const submittedPath = window.location.pathname;
        setLinkSaveError(null);
        setIsApplyingLink(true);
        let saved = await saveRoomData(roomLink);
        // A rename confirmed by reloading from the database can still leave
        // rebased edits in the form. Save them before replacing the route.
        if (
            saved &&
            window.location.pathname === submittedPath &&
            !sameEditorSnapshot(roomDataRef.current, syncedSnapshotRef.current)
        ) {
            saved = await saveRoomData(roomLink);
        }
        if (
            !saved ||
            syncedSnapshotRef.current.roomLink !== roomLink ||
            !sameEditorSnapshot(
                roomDataRef.current,
                syncedSnapshotRef.current,
            ) ||
            window.location.pathname !== submittedPath
        ) {
            setIsApplyingLink(false);
            return;
        }

        const room = { id: roomId, link: roomLink, ownerUsername };
        const editorPath = getRoomPath(room, "edit");
        const href = editorPath + window.location.search + window.location.hash;
        roomNavigation?.rememberEditorRoomPath(roomId, getRoomPath(room));
        startNavigationProgress();
        if (!roomNavigation?.replaceEditorPath(href))
            router.replace(href, { scroll: false });
    };

    const handleBack = async () => {
        await saveRoomData();
        if (syncedSnapshotRef.current.roomLink !== openedLink) {
            const href = getRoomPath({
                id: roomId,
                link: syncedSnapshotRef.current.roomLink,
                ownerUsername,
            });
            roomNavigation?.rememberEditorRoomPath(roomId, href);
            if (!editorBack) {
                router.replace(href);
                return;
            }
        }
        if (editorBack) editorBack();
        else router.back();
    };

    const handlePlay = async () => {
        await saveRoomData();
        startNavigationProgress();
        const href = getRoomPath({
            id: roomId,
            link: syncedSnapshotRef.current.roomLink,
            ownerUsername,
        });
        let handled = false;
        navigate?.(href, "pop", () => {
            handled = true;
        });
        if (!handled) router.push(href);
    };

    useEffect(() => {
        if (
            !isLoadedRef.current ||
            !roomId ||
            items === null ||
            sameEditorSnapshot(
                {
                    ...roomDataRef.current,
                    roomLink: syncedSnapshotRef.current.roomLink,
                },
                syncedSnapshotRef.current,
            )
        )
            return;

        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
        }

        saveTimerRef.current = setTimeout(() => {
            if (maxSaveTimerRef.current) {
                clearTimeout(maxSaveTimerRef.current);
                maxSaveTimerRef.current = null;
            }
            void saveRoomData();
        }, 1000);

        if (!maxSaveTimerRef.current) {
            maxSaveTimerRef.current = setTimeout(() => {
                if (saveTimerRef.current) {
                    clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = null;
                }
                maxSaveTimerRef.current = null;
                saveRoomData();
            }, 8000);
        }
    }, [
        roomTitle,
        roomExplanation,
        maxPlayers,
        gameDuration,
        bombCount,
        disabledFormats,
        items,
        roomId,
        syncRevision,
        saveRoomData,
    ]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
            }
            if (maxSaveTimerRef.current) {
                clearTimeout(maxSaveTimerRef.current);
            }
        };
    }, []);

    return (
        <Shell
            roomEditor
            inert={isApplyingLink}
            className="px-4 button-group-col pt-12 sm:pt-0"
            size="large"
        >
            {(editorSyncError || saveError) && (
                <div
                    className="flex items-center gap-4 text-sm text-red-500"
                    role="alert"
                >
                    <span data-cursor="text">
                        {editorSyncError || saveError}
                    </span>
                    <Button
                        padding="small"
                        onClick={() => {
                            if (!editorSyncError) {
                                void saveRoomData();
                                return;
                            }
                            const pending = pendingLatestRoomRef.current;
                            if (pending) {
                                ++saveGenerationRef.current;
                                applyLatestRoom(pending);
                            } else {
                                void refreshRoomData();
                            }
                        }}
                    >
                        {editorSyncError ? "最新を読み込む" : "再試行"}
                    </Button>
                </div>
            )}
            <div className="mb-12 w-full button-group-col">
                <div className="flex w-full items-center">
                    <ShellBackButton
                        variant="text"
                        iconName="chevronLeft"
                        padding="small"
                        aria-label="戻る"
                        onClick={() => void handleBack()}
                    />
                    <Button
                        variant="text"
                        iconName={
                            roomVisibility === "public"
                                ? "earth"
                                : roomVisibility === "unlisted"
                                  ? "link"
                                  : "lock"
                        }
                        padding="small"
                        onClick={openVisibilitySettings}
                    />
                    <input
                        className="w-full outline-none text-2xl font-bold font-mono"
                        value={roomTitle}
                        placeholder="セット名"
                        data-cursor="text"
                        onChange={(e) => setRoomTitle(e.target.value)}
                    />
                </div>
                <EditorError message={validateTitle(roomTitle)} />
            </div>

            <div
                data-cursor="text"
                className="font-bold flex w-fit text-lg ml-3"
            >
                一般
            </div>

            <div className="min-w-0 button-group-col">
                <Input
                    onChange={(e) => setRoomExplanation(e.target.value)}
                    label="説明"
                    variant="textarea"
                    value={roomExplanation}
                />
                <EditorError message={validateExplanation(roomExplanation)} />
            </div>

            <div className="grid w-full grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-3 lg:items-start">
                <Picker
                    name="最大プレイヤー数"
                    labelPrefix="上限"
                    selection={Math.max(0, Number(maxPlayers) - 2)}
                    items={Array.from(
                        { length: 15 },
                        (_, index) => `${index + 2}人`,
                    )}
                    itemIcons={Array(15).fill(null)}
                    onSelected={(index) => {
                        const nextMax = index + 2;
                        setMaxPlayers(String(nextMax));
                        setBombCount((current) =>
                            current === null
                                ? null
                                : Math.min(current, nextMax, 4),
                        );
                    }}
                />
                <Picker
                    name="爆弾数"
                    labelPrefix="爆弾"
                    selection={bombCount ?? 0}
                    items={[
                        "自動",
                        ...Array.from(
                            { length: Math.min(Number(maxPlayers), 4) },
                            (_, index) => `${index + 1}個`,
                        ),
                    ]}
                    itemIcons={Array(Math.min(Number(maxPlayers), 4) + 1).fill(
                        null,
                    )}
                    onSelected={(index) =>
                        setBombCount(index === 0 ? null : index)
                    }
                />
                <Picker
                    name="ゲーム時間"
                    labelPrefix="時間"
                    selection={(gameDuration ?? 0) / 10 - 1}
                    items={["1分", "2分", "3分"]}
                    itemIcons={[null, null, null]}
                    onSelected={(index) => setGameDuration(index * 10 + 10)}
                />
            </div>

            <div className="button-group w-full">
                <div className="w-full flex flex-col">
                    <div className="button-group-col">
                        <Input
                            onChange={(e) => setRoomLink(e.target.value)}
                            label="リンク"
                            font="mono"
                            inputClassName="pl-7.5"
                            className={`transition-all w-full duration-(--duration-etb) ease-etb`}
                            value={roomLink}
                            disableLabelAnimation={true}
                        >
                            <div className="font-mono opacity-50 absolute top-4 left-5 pointer-events-none">
                                /
                            </div>
                        </Input>
                        <EditorError
                            message={
                                validateLink(roomLink) ??
                                (linkSaveError?.value === roomLink
                                    ? linkSaveError.message
                                    : null)
                            }
                        />
                    </div>
                    <ApplyChanges
                        open={roomLink !== openedLink}
                        pending={isApplyingLink}
                        disabled={Boolean(validateLink(roomLink))}
                        onClick={() => void handleApplyLink()}
                    />
                </div>

                <div className="w-16">
                    <Dialog
                        button={
                            <Button
                                className="w-fit shrink-0"
                                onClick={() => {
                                    if (items && items.length !== 0)
                                        void handlePlay();
                                    else setShowPlayWarning(true);
                                }}
                                variant="primary"
                                padding="large"
                                iconName="play"
                            />
                        }
                        open={showPlayWarning}
                        onClose={() => setShowPlayWarning(false)}
                        title="セットに問題がありません"
                        description="ゲームをプレイするためには、セットに最低でも1つの問題が必要です。"
                        alignment="vertical"
                    >
                        <Button
                            onClick={() => handlePlay()}
                            iconName="play"
                            variant="primary"
                            className="w-full"
                        >
                            プレイ
                        </Button>
                        <Button
                            onClick={() => setShowPlayWarning(false)}
                            iconName="x"
                            className="w-full"
                        >
                            キャンセル
                        </Button>
                    </Dialog>
                </div>
            </div>

            <h2
                id="room-editor-settings"
                data-cursor="text"
                className="font-bold flex w-fit text-lg mt-4 ml-3"
            >
                設定
            </h2>

            <section
                aria-labelledby="room-editor-settings"
                data-editor-ready={editorReady ? "true" : "false"}
                className="w-full grid gap-4 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]"
            >
                <Dialog
                    button={
                        <Button
                            onClick={openVisibilitySettings}
                            className="w-full"
                            iconName="eye"
                        >
                            公開設定
                        </Button>
                    }
                    title="公開設定"
                    open={showVisibilitySettings}
                    alignment="vertical"
                    size="middle"
                    onClose={() => setShowVisibilitySettings(false)}
                >
                    <Selection
                        items={["公開", "限定公開", "非公開"]}
                        selection={VISIBILITY_OPTIONS.indexOf(
                            visibilitySelection,
                        )}
                        onSelected={(index) => {
                            setVisibilitySelection(
                                VISIBILITY_OPTIONS[index] ?? "unlisted",
                            );
                            setVisibilityError("");

                            if (index !== 2) {
                                setNewPassword("");
                                setConfirmPassword("");
                            }
                        }}
                    />

                    <Toggle
                        label="パスワードを設定"
                        ariaLabel="パスワードを設定"
                        checked={canEditPassword}
                        disabled={
                            visibilitySelection !== "private" ||
                            isUpdatingVisibilitySettings
                        }
                        onChange={(enabled) => {
                            setPasswordEnabled(enabled);
                            setVisibilityError("");
                            if (!enabled) {
                                setNewPassword("");
                                setConfirmPassword("");
                            }
                        }}
                    />
                    <Input
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        label="パスワード"
                        type="password"
                        disabled={
                            !canEditPassword || isUpdatingVisibilitySettings
                        }
                    />
                    <Input
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        label="パスワードの確認"
                        type="password"
                        disabled={
                            !canEditPassword || isUpdatingVisibilitySettings
                        }
                    />

                    <div className="button-group w-full">
                        <Button
                            className="w-full"
                            onClick={() => setShowVisibilitySettings(false)}
                            iconName="x"
                        >
                            キャンセル
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => handleVisibilityUpdate()}
                            className="w-full"
                            iconName="check"
                            loading={isUpdatingVisibilitySettings}
                        >
                            完了
                        </Button>
                    </div>
                    <EditorError message={visibilityError} />
                </Dialog>

                <Dialog
                    button={
                        <Button
                            onClick={() => setShowStudyFormats(true)}
                            className="w-full"
                            iconName="bookOpen"
                        >
                            学習形式
                        </Button>
                    }
                    title="学習形式"
                    open={showStudyFormats}
                    alignment="vertical"
                    onClose={() => setShowStudyFormats(false)}
                >
                    {DISABLABLE_FORMATS.map((format) => {
                        const label =
                            ANSWER_MODE_LABELS[answerModeFromFormat(format)];
                        return (
                            <Toggle
                                label={label}
                                key={format}
                                ariaLabel={label}
                                checked={!disabledFormats.includes(format)}
                                onChange={(enabled) =>
                                    setDisabledFormats((current) =>
                                        orderedDisabledFormats(
                                            enabled
                                                ? current.filter(
                                                      (value) =>
                                                          value !== format,
                                                  )
                                                : [...current, format],
                                        ),
                                    )
                                }
                            />
                        );
                    })}
                    <Button
                        variant="primary"
                        onClick={() => setShowStudyFormats(false)}
                        className="w-full"
                        iconName="check"
                    >
                        完了
                    </Button>
                </Dialog>

                <div className="button-group-col">
                    <Button
                        onClick={() => handleExportWords()}
                        className=""
                        iconName={isExported ? "check" : "download"}
                    >
                        {!isExported && "エクスポート"}
                    </Button>
                    <EditorError message={exportError} />
                </div>

                <Dialog
                    button={
                        <Button
                            onClick={() => {
                                setDeleteError("");
                                setShowDeleteDialog(true);
                            }}
                            variant="danger"
                            className=""
                            iconName="trash"
                        >
                            セットを削除
                        </Button>
                    }
                    title="本当にこのセットを削除しますか？"
                    description="この操作は取り消すことができません。"
                    open={showDeleteDialog}
                    alignment="vertical"
                    onClose={() => setShowDeleteDialog(false)}
                >
                    <Button
                        variant="danger"
                        iconName="trash"
                        className="w-full"
                        onClick={() => handleDeleteRoom()}
                        loading={isDeletingRoom}
                    >
                        削除
                    </Button>
                    <Button
                        iconName="x"
                        className="w-full"
                        onClick={() => setShowDeleteDialog(false)}
                    >
                        キャンセル
                    </Button>
                    <EditorError message={deleteError} />
                </Dialog>
            </section>

            <div
                data-cursor="text"
                className="font-bold flex w-fit text-lg mt-4 ml-3"
            >
                問題
            </div>

            {items && (
                <div className="w-full button-group">
                    <Button
                        onClick={() => {
                            setShowImportInput(false);
                            setItems([
                                {
                                    id: crypto.randomUUID(),
                                    type: "typed_recall",
                                    prompt: "",
                                    answer: "",
                                },
                                ...items,
                            ]);

                            posthog.capture("item_added", {
                                room_id: roomId,
                                visibility: roomVisibility,
                            });
                        }}
                        className="w-full"
                        iconName="plus"
                    >
                        追加
                    </Button>

                    <Button
                        onClick={() => {
                            setShowGenerationInput(!showGenerationInput);
                            setGenerationPrompt("");
                            setGenerationError("");
                            setGeneratedWords([]);
                            setShowImportInput(false);
                        }}
                        disabled={isGeminiUsageLoading || isGeminiLimitReached}
                        iconName="wandSparkles"
                    />

                    <Button
                        onClick={() => {
                            setImportError("");
                            setImportData("");
                            setShowImportInput(!showImportInput);
                            setShowGenerationInput(false);
                        }}
                        iconName="upload"
                    />
                    <Dialog
                        title="問題のインポート"
                        size="middle"
                        alignment="vertical"
                        open={showImportDialog}
                        onClose={() => setShowImportDialog(false)}
                    >
                        <div className="w-full px-2 button-group-col items-start">
                            <div data-cursor="text">
                                JSONは、問題文をキー、回答を値にした1つのオブジェクトで貼り付けてください:
                            </div>
                            <div data-cursor="text">
                                {" "}
                                <pre className="text-sm">
                                    {`{\n    "ねこ": "cat",\n    "日本の憲法の名前は？": "にほんこくけんぽう"\n}`}
                                </pre>
                            </div>
                            <div data-cursor="text">
                                CSVはヘッダーなしの2列で貼り付けてください:
                            </div>
                            <pre className="text-sm" data-cursor="text">
                                {
                                    "りんご,apple\n日本の憲法の名前は？,にほんこくけんぽう"
                                }
                            </pre>
                        </div>
                        <Button
                            onClick={() => setShowImportDialog(false)}
                            variant="primary"
                            className="w-full"
                            iconName="check"
                        >
                            完了
                        </Button>
                    </Dialog>
                </div>
            )}

            {items && (
                <div className="flex flex-col">
                    <Collapsible
                        open={showGenerationInput}
                        className={`flex z-2 ${showGenerationInput ? "mb-4" : "scale-y-0 py-0 opacity-0 blur-md pointer-events-none"} rounded-3xl sm:-mx-4 bg-(--color-background) button-group-col origin-top ease-etb transition-all duration-(--duration-etb)`}
                        childrenClassName="p-4 button-group-col items-center"
                    >
                        <form
                            className="button-group w-full"
                            onSubmit={async (event) => {
                                event.preventDefault();
                                if (
                                    validateGenerationTheme(generationPrompt) ||
                                    isGenerating ||
                                    !showGenerationInput
                                )
                                    return;
                                setIsGenerating(true);
                                setGenerationError("");

                                try {
                                    const generatedWords =
                                        await generateWordsAction(
                                            generationPrompt,
                                        );

                                    if ("error" in generatedWords) {
                                        setGeneratedWords([]);
                                        setGenerationError(
                                            generatedWords.error,
                                        );
                                    } else {
                                        setGeneratedWords(generatedWords.words);
                                    }
                                } catch (error) {
                                    reportClientIncident(
                                        "ai.generate_request",
                                        error,
                                    );

                                    setGeneratedWords([]);
                                    setGenerationError(
                                        "問題の生成に失敗しました。もう一度お試しください。",
                                    );
                                } finally {
                                    setIsGenerating(false);
                                    await refreshGeminiUsage();
                                }
                            }}
                        >
                            <Input
                                value={generationPrompt}
                                label="テーマ"
                                maxLength={MAX_GENERATION_THEME_LENGTH}
                                onChange={(e) =>
                                    setGenerationPrompt(e.target.value)
                                }
                                className="w-full"
                            />
                            <Button
                                type="submit"
                                loading={isGenerating}
                                disabled={Boolean(
                                    validateGenerationTheme(generationPrompt),
                                )}
                                iconName="chevronRight"
                                variant="primary"
                                padding="large"
                            />
                        </form>

                        {generatedWords.length !== 0 && (
                            <div
                                className={`grid gap-4 grid-cols-[repeat(auto-fit,minmax(256px,1fr))] origin-top w-full animate-appear transition-all ease-etb duration-(--duration-etb)`}
                            >
                                {generatedWords.map((word, index) => (
                                    <div
                                        data-cursor="text"
                                        className="truncate font-serif rounded-lg bg-(--color-background-secondary) py-1 px-2"
                                        key={index}
                                    >
                                        {word.jp}
                                        <div className="w-full">{word.en}</div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {generatedWords?.length !== 0 && (
                            <div className="button-group w-full">
                                <Button
                                    onClick={() =>
                                        setShowGenerationInput(false)
                                    }
                                    className="w-full animate-appear"
                                    iconName="x"
                                >
                                    キャンセル
                                </Button>
                                <Button
                                    variant="primary"
                                    className="w-full animate-appear"
                                    iconName="plus"
                                    onClick={() => {
                                        if (!generatedWords) return;

                                        const generatedItems: TypedRecallItem[] =
                                            generatedWords.map((word) => ({
                                                id: crypto.randomUUID(),
                                                type: "typed_recall",
                                                prompt: word.jp,
                                                answer: word.en,
                                            }));

                                        setItems([...generatedItems, ...items]);
                                        setShowGenerationInput(false);
                                    }}
                                >
                                    追加
                                </Button>
                            </div>
                        )}

                        <EditorError message={generationError} />
                    </Collapsible>
                    <Collapsible
                        open={showImportInput}
                        className={`z-2 ${showImportInput ? "mb-4" : "scale-y-0 py-0 opacity-0 blur-md pointer-events-none"} rounded-3xl sm:-mx-4 bg-(--color-background) button-group-col origin-top ease-etb transition-all duration-(--duration-etb)`}
                        childrenClassName="p-4 button-group-col items-center"
                    >
                        <div data-cursor="text" className="p-2">
                            問題は2列のCSV、または問題と回答のペアを並べたJSONで貼り付けてください。
                            <Button
                                onClick={() => setShowImportDialog(true)}
                                variant="text"
                            >
                                詳しく見る
                            </Button>
                        </div>
                        <Input
                            value={importData}
                            variant="textarea"
                            inputClassName="h-48"
                            font="mono"
                            onChange={(e) => setImportData(e.target.value)}
                            label="問題データ"
                        />
                        {importData && (
                            <div className="w-full animate-appear grid gap-4 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                                <Button
                                    onClick={() => setShowImportInput(false)}
                                    className="w-full"
                                    iconName="x"
                                >
                                    キャンセル
                                </Button>
                                <Button
                                    variant="primary"
                                    className="w-full"
                                    iconName="plus"
                                    onClick={() => handleImportWords()}
                                >
                                    インポート
                                </Button>
                            </div>
                        )}
                        <EditorError message={importError} />
                    </Collapsible>
                    <div ref={itemListRef} className="button-group-col">
                        <DndContext
                            sensors={sensors}
                            modifiers={[restrictWordDrag]}
                            collisionDetection={closestCenter}
                            onDragEnd={handleDragEnd}
                        >
                            <SortableContext
                                items={items.map((item) => item.id)}
                                strategy={verticalListSortingStrategy}
                            >
                                {items.map((item, index) => (
                                    <SortableItem key={item.id} id={item.id}>
                                        <div className="items-center button-group w-full">
                                            <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(200px,1fr))] w-full">
                                                <div className="button-group-col">
                                                    <Input
                                                        label="問題"
                                                        font="serif"
                                                        value={item.prompt}
                                                        onChange={(e) => {
                                                            const newItems =
                                                                items.map(
                                                                    (
                                                                        currentItem,
                                                                        itemIndex,
                                                                    ) =>
                                                                        itemIndex ===
                                                                        index
                                                                            ? {
                                                                                  ...currentItem,
                                                                                  prompt: e
                                                                                      .target
                                                                                      .value,
                                                                              }
                                                                            : currentItem,
                                                                );
                                                            setItems(newItems);
                                                        }}
                                                    />
                                                    <EditorError
                                                        message={
                                                            !item.prompt.trim()
                                                                ? "この項目は必須です。"
                                                                : promptLengthError(
                                                                      item.prompt,
                                                                  )
                                                        }
                                                    />
                                                </div>
                                                <div className="button-group-col">
                                                    <Input
                                                        label="回答"
                                                        font="serif"
                                                        value={item.answer}
                                                        onChange={(e) => {
                                                            const newItems =
                                                                items.map(
                                                                    (
                                                                        currentItem,
                                                                        itemIndex,
                                                                    ) =>
                                                                        itemIndex ===
                                                                        index
                                                                            ? {
                                                                                  ...currentItem,
                                                                                  answer: e
                                                                                      .target
                                                                                      .value,
                                                                              }
                                                                            : currentItem,
                                                                );
                                                            setItems(newItems);
                                                        }}
                                                    />
                                                    <EditorError
                                                        message={
                                                            !item.answer.trim()
                                                                ? "この項目は必須です。"
                                                                : answerLengthError(
                                                                      item.answer,
                                                                  )
                                                        }
                                                    />
                                                </div>
                                            </div>

                                            <div>
                                                <Button
                                                    onClick={() => {
                                                        const newItems =
                                                            items.filter(
                                                                (
                                                                    _,
                                                                    itemIndex,
                                                                ) =>
                                                                    itemIndex !==
                                                                    index,
                                                            );
                                                        setItems(newItems);
                                                    }}
                                                    className="h-fit"
                                                    padding="large"
                                                    iconName="trash"
                                                />
                                            </div>
                                        </div>
                                    </SortableItem>
                                ))}
                            </SortableContext>
                        </DndContext>
                    </div>
                </div>
            )}

            <div
                className={`fixed z-1 inset-0 flex items-center justify-center ${!(showImportInput || showGenerationInput) && "opacity-0 pointer-events-none scale-105"} transition-all duration-(--duration-etb) ease-etb`}
                role="dialog"
                aria-modal="true"
                aria-labelledby="dialog-title"
                aria-describedby={
                    showImportInput || showGenerationInput
                        ? "dialog-description"
                        : undefined
                }
            >
                <button
                    type="button"
                    aria-label="ダイアログを閉じる"
                    onClick={() => {
                        setShowImportInput(false);
                        setShowGenerationInput(false);
                    }}
                    className={`absolute inset-0 cursor-default ${(showImportInput || showGenerationInput) && "bg-(--color-background-secondary)/50"} transition-all duration-(--duration-etb) ease-etb`}
                />
            </div>
        </Shell>
    );
}
