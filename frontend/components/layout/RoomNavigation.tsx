"use client";

import {
    getProfileMorphKey,
    getProfileUsername,
    getRoomSubroute,
} from "@/lib/room/urls";
import { getRoomListNavigationItems } from "@/lib/room/list-navigation";

import {
    Component,
    createContext,
    useContext,
    type ReactNode,
    type RefObject,
} from "react";
import { capturePageMorph, type PageMorph } from "./page-morph";
import { capturePageSlide } from "./page-slide";
import { getNavigationViewport } from "./page-snapshot";
import { prefersReducedMotion } from "./slide-motion";
import {
    centerRoomListCard,
    type RoomListSelection,
} from "@/lib/room/list-return";
import type { NavigationDirection } from "./Navigation";

type Entry = {
    id: number;
    path: string;
    kind: "list" | "detail" | "editor" | null;
    roomKey?: string;
    // Only an author-link push creates a profile return destination.
    profileMorphKey?: string;
    top: number;
    previous?: Entry;
    // A room visit keeps its own selection even if the list entry is reused.
    selectedRoom?: RoomListSelection;
    selection?: RoomListSelection;
    returnSelection?: RoomListSelection;
    editedRoom?: { id: string; path: string };
};

type Request = {
    path: string;
    direction: NavigationDirection;
    from: Entry;
    history?: Entry;
    relatedRoomKey?: string;
    profileMorphKey?: string;
    selection?: RoomListSelection;
    center?: boolean;
    source?: HTMLElement;
    slide?: boolean;
};

type Visual =
    | { kind: "slide"; animation: ReturnType<typeof capturePageSlide> }
    | { kind: "morph"; animation: PageMorph };

type Commit = {
    request: Request;
    visual?: Visual;
    userScrolled?: () => boolean;
};

const historyKey = "etbRoomEntry";
const listPaths = new Set(
    getRoomListNavigationItems(true).map(({ url }) => url),
);
const normalize = (path: string) => path.replace(/\/+$/, "") || "/";
const isEditor = (path: string) => getRoomSubroute(path) === "edit";

type Props = {
    pathname: string | null;
    viewport: RefObject<HTMLDivElement | null>;
    push: (href: string, options: { scroll: false }) => void;
    back: () => void;
    replace: (href: string, options: { scroll: false }) => void;
    refresh: () => void;
    children: ReactNode;
};

const RoomNavigationContext = createContext<RoomNavigation | null>(null);
export const useRoomNavigation = () => useContext(RoomNavigationContext);

function morphTarget(root: HTMLElement, key?: string) {
    return Array.from(
        root.querySelectorAll<HTMLElement>("[data-navigation-morph-target]"),
    ).find((element) => element.dataset.navigationMorphTarget === key);
}

// Only the persistent root participates in room scroll restoration. Nested
// Navigation providers still control the scope of other navigation animations.
export default class RoomNavigation extends Component<Props> {
    private entries = new Map<string, Entry>();
    private current?: Entry;
    private lastListPath = "/";
    private request?: Request;
    private pendingBack?: { from: Entry; path: string };
    private waiting?: Commit;
    private clearListWait?: () => void;
    private disposeAnimation?: () => void;
    private sequence = 0;

    componentDidMount() {
        window.addEventListener("popstate", this.onPopState, true);
        document.addEventListener("click", this.onLinkClick, true);
    }

    componentWillUnmount() {
        window.removeEventListener("popstate", this.onPopState, true);
        document.removeEventListener("click", this.onLinkClick, true);
        this.cancel();
    }

    initialize() {
        if (!this.current) this.recordEntry();
    }

    private path() {
        return normalize(this.props.pathname ?? "/");
    }

    private contentViewport() {
        const root = this.props.viewport.current;
        return root && getNavigationViewport(root);
    }

    private recordEntry(request?: Request) {
        const viewport = this.contentViewport();
        const detail =
            viewport?.querySelector<HTMLElement>("[data-room-detail]");
        const kind = viewport?.querySelector("[data-room-editor]")
            ? "editor"
            : viewport?.querySelector("[data-room-list]")
              ? "list"
              : detail
                ? "detail"
                : null;
        const entry: Entry = request?.history ?? {
            id: ++this.sequence,
            path: this.path(),
            kind,
            top: 0,
            previous: request?.from,
            profileMorphKey: request?.profileMorphKey,
            selectedRoom:
                request?.from.kind === "list"
                    ? request.from.selection
                    : undefined,
        };
        entry.kind = kind;
        entry.roomKey = detail?.dataset.navigationMorphTarget;
        if (kind === "list") entry.returnSelection = request?.selection;
        if (kind === "list" && listPaths.has(entry.path))
            this.lastListPath = entry.path;
        this.current = entry;
        // App Router keeps its own state on the entry. The browser must leave
        // scroll restoration for room entries to the commit below.
        window.history.scrollRestoration = kind ? "manual" : "auto";
        if (!kind) return;
        const key = `${performance.timeOrigin}:${entry.id}`;
        this.entries.set(key, entry);
        window.history.replaceState(
            { ...window.history.state, [historyKey]: key },
            "",
        );
    }

    rememberSelection = (selection: RoomListSelection) => {
        if (this.current?.kind === "list") this.current.selection = selection;
    };

    listReturn = (path: string) => {
        const normalized = normalize(path);
        if (this.request?.path === normalized) return this.request.selection;
        return this.current?.path === normalized
            ? this.current.returnSelection
            : undefined;
    };

    listBackPath = (path: string | null) => {
        const normalized = normalize(path ?? "/");
        const request =
            this.request?.path === normalized ? this.request : undefined;
        const entry = request
            ? (request.history ?? request.from)
            : this.current;
        // During a push the destination has not been recorded yet. During a
        // history traversal, use the restored entry's own predecessor instead.
        const previousVisit =
            request && !request.history ? request.from : entry?.previous;
        if (previousVisit?.kind === "detail") return previousVisit.path;

        for (
            let previous = entry;
            previous?.kind;
            previous = previous.previous
        ) {
            if (previous.kind === "list") return previous.path;
        }
        return this.lastListPath;
    };

    profileBackPath = (path: string | null) => {
        const normalized = normalize(path ?? "/");
        const request =
            this.request?.path === normalized ? this.request : undefined;
        if (request && !request.history) {
            return request.profileMorphKey ? request.from.path : undefined;
        }
        const entry = request?.history ?? this.current;
        return entry?.path === normalized && entry.profileMorphKey
            ? entry.previous?.path
            : undefined;
    };

    private clearVisual() {
        this.disposeAnimation?.();
        this.disposeAnimation = undefined;
    }

    private cancel() {
        this.request = undefined;
        this.stopListWait();
        this.clearVisual();
    }

    private onLinkClick = (event: MouseEvent) => {
        if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey ||
            !(event.target instanceof Element)
        )
            return;
        const link = event.target.closest<HTMLAnchorElement>("a[href]");
        if (!link || link.download || (link.target && link.target !== "_self"))
            return;
        const path = normalize(link.pathname);
        // Do not cancel an acknowledged popstate while its destination is still
        // rendering, or send another history.back() for the same visit.
        if (
            link.origin === window.location.origin &&
            this.pendingBack?.from === this.current &&
            this.pendingBack?.path === path
        ) {
            event.preventDefault();
            return;
        }
        if (path !== this.current?.path) this.cancel();
    };

    rememberEditorRoomPath = (id: string, path: string) => {
        if (this.current?.kind === "editor")
            this.current.editedRoom = { id, path };
    };

    replaceEditorPath = (href: string) => {
        const from = this.current;
        if (from?.kind !== "editor") return false;

        const path = normalize(new URL(href, window.location.href).pathname);
        this.cancel();
        this.request = {
            path,
            from,
            direction: "push",
            history: { ...from, path, top: window.scrollY },
        };
        this.props.replace(href, { scroll: false });
        return true;
    };

    private onPopState = (event: PopStateEvent) => {
        const from = this.current;
        const path = normalize(window.location.pathname);
        const history = this.entries.get(event.state?.[historyKey]);
        if (
            this.pendingBack &&
            (this.pendingBack.from !== from || this.pendingBack.path !== path)
        ) {
            this.pendingBack = undefined;
        }
        this.cancel();
        if (!from || history === from) return;
        from.top = window.scrollY;
        if (!history?.kind || history.path !== path) return;
        // Browser and in-app back both traverse the previous entry. If it
        // represents the renamed room, replace that entry with its saved link.
        const edited = from.kind === "editor" ? from.editedRoom : undefined;
        if (
            edited &&
            history.kind === "detail" &&
            history.roomKey === edited.id &&
            path !== edited.path
        ) {
            // Handle this entry before the App Router restores the expired URL.
            event.stopImmediatePropagation();
            history.path = edited.path;
            this.request = {
                path: edited.path,
                from,
                history,
                direction: "pop",
            };
            this.props.replace(
                edited.path + window.location.search + window.location.hash,
                { scroll: false },
            );
            return;
        }
        const center =
            history.kind === "list" &&
            from.previous === history &&
            !!from.selectedRoom?.roomId;
        const direction = from.id > history.id ? "pop" : "push";
        // For adjacent detail visits the newer room's ID is the shared key
        // between its detail shell and the card on the older room's page.
        const relatedRoomKey =
            from.kind === "detail" &&
            history.kind === "detail" &&
            (direction === "pop"
                ? from.previous === history
                : history.previous === from)
                ? (direction === "pop" ? from : history).roomKey
                : undefined;
        const profileVisit = direction === "pop" ? from : history;
        const sourceVisit = direction === "pop" ? history : from;
        const profileMorphKey =
            profileVisit.previous === sourceVisit
                ? profileVisit.profileMorphKey
                : undefined;
        this.request = {
            path,
            from,
            history,
            center,
            direction,
            relatedRoomKey,
            profileMorphKey,
            selection:
                history.kind === "list"
                    ? center
                        ? from.selectedRoom
                        : (history.selection ?? history.returnSelection)
                    : undefined,
        };
    };

    navigate = (
        target: string,
        direction: NavigationDirection,
        source?: HTMLElement,
    ) => {
        const from = this.current;
        const url = new URL(target, window.location.href);
        const path = normalize(url.pathname);
        if (
            !from ||
            url.origin !== window.location.origin ||
            path === from.path
        )
            return false;
        if (
            direction === "pop" &&
            this.pendingBack?.from === from &&
            this.pendingBack.path === path
        )
            return true;
        if (
            direction === "pop" &&
            from.previous?.path === path &&
            normalize(window.location.pathname) === from.path
        ) {
            this.cancel();
            this.pendingBack = { from, path };
            try {
                this.props.back();
            } catch (error) {
                this.pendingBack = undefined;
                throw error;
            }
            return true;
        }
        const username = getProfileUsername(path.slice(1));
        const opensProfile = from.kind === "detail" && username !== null;
        const profileMorphKey =
            opensProfile &&
            username !== null &&
            source?.dataset.navigationMorphTarget ===
                getProfileMorphKey(username)
                ? getProfileMorphKey(username)
                : undefined;
        if (!source && !isEditor(path) && !opensProfile) return false;

        this.cancel();
        // A direct detail visit has no previous feed history entry.
        const key =
            direction === "pop" && listPaths.has(path)
                ? source?.dataset.navigationMorphTarget
                : undefined;
        this.request = {
            path,
            from,
            direction: opensProfile ? "push" : direction,
            source,
            profileMorphKey,
            slide: opensProfile && !profileMorphKey,
            selection: key
                ? { roomId: key, keyword: "", scrollTop: 0 }
                : undefined,
            center: Boolean(key),
        };
        try {
            this.props.push(target, { scroll: false });
        } catch (error) {
            this.cancel();
            throw error;
        }
        return true;
    };

    editorBack = () => {
        // A directly opened editor may not have a tracked previous entry.
        // After a rename, return to its saved detail rather than an old alias.
        const from = this.current;
        if (from?.kind === "editor" && !from.previous && from.editedRoom) {
            const path = from.editedRoom.path;
            this.cancel();
            this.request = { path, from, direction: "pop" };
            this.props.replace(path, { scroll: false });
            return;
        }
        this.props.back();
    };

    getSnapshotBeforeUpdate(previous: Props): Commit | null {
        if (previous.pathname === this.props.pathname) return null;
        this.clearVisual();
        this.stopListWait();
        const request = this.request;
        if (this.current && !request?.history)
            this.current.top = window.scrollY;
        if (!request) return null;
        return { request, visual: this.capture(request) };
    }

    private capture(request: Request): Visual | undefined {
        const viewport = this.contentViewport();
        if (!viewport || request.path !== this.path() || prefersReducedMotion())
            return;
        // Before DOM mutation both the current layout and scroll offset are
        // still available, independent of how long the route took to load.
        if (
            request.slide ||
            request.from.kind === "editor" ||
            isEditor(request.path)
        ) {
            return { kind: "slide", animation: capturePageSlide(viewport) };
        }
        if (!viewport.hasAttribute("data-room-browse")) return;
        const key =
            request.profileMorphKey ??
            (request.from.kind === "list"
                ? request.history?.selectedRoom?.roomId
                : request.center
                  ? request.from.roomKey
                  : request.relatedRoomKey);
        const source = request.source ?? morphTarget(viewport, key);
        if (!source || !viewport.contains(source)) return;
        const animation = capturePageMorph(viewport, source);
        if (animation) return { kind: "morph", animation };
    }

    componentDidUpdate(
        previous: Props,
        _state: unknown,
        commit: Commit | null,
    ) {
        if (previous.pathname === this.props.pathname) return;
        this.pendingBack = undefined;
        this.request = undefined;
        const request = commit?.request;
        const matches = request?.path === this.path();
        this.recordEntry(matches ? request : undefined);
        // Route-handler revalidation expires server data, not the browser's
        // Router Cache. Refresh the list after leaving the old editor URL.
        if (commit?.request.from.editedRoom && this.current?.kind === "list") {
            this.props.refresh();
        }
        if (!commit) return;

        if (matches && this.current?.kind === "list" && request?.selection) {
            this.waiting = commit;
            this.beginListWait(commit);
            const viewport = this.contentViewport();
            const list =
                viewport?.querySelector<HTMLElement>("[data-room-list]");
            if (list?.dataset.roomList === "ready") this.listReady();
            else if (viewport && commit.visual?.kind === "slide")
                this.holdSlide(viewport, commit.visual.animation);
            return;
        }

        // Scroll also on reduced motion and when a redirect prevents capture.
        window.scrollTo({
            top: matches ? (request?.history?.top ?? 0) : 0,
            behavior: "instant",
        });
        if (matches && !this.waitForRelatedCard(commit)) this.play(commit);
    }

    private waitForRelatedCard(commit: Commit) {
        const { request, visual } = commit;
        const key = request.relatedRoomKey;
        const viewport = this.contentViewport();
        const detail = viewport?.querySelector("[data-room-detail]");
        const pending = "[data-related-rooms-pending]";
        if (
            !key ||
            !viewport ||
            request.direction !== "pop" ||
            !detail?.querySelector(pending) ||
            morphTarget(viewport, key)
        )
            return false;

        // The restored page can commit its shell before the card streams in.
        // Keep the outgoing frame visible until we can measure the live card.
        const animation =
            visual?.kind === "morph" ? visual.animation : undefined;
        const initialTop = window.scrollY;
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const onMotion = () => {
            if (motion.matches) animation?.dispose();
        };
        const stopWaiting = () => {
            observer.disconnect();
            window.clearTimeout(timeout);
            motion.removeEventListener("change", onMotion);
        };
        const finish = () => {
            stopWaiting();
            this.disposeAnimation = undefined;
            // The shorter fallback may have clamped the first restoration.
            if (window.scrollY === initialTop) {
                window.scrollTo({
                    top: request.history?.top ?? 0,
                    behavior: "instant",
                });
            }
            this.play(commit);
        };
        const observer = new MutationObserver(() => {
            if (morphTarget(viewport, key) || !detail.querySelector(pending))
                finish();
        });
        const timeout = window.setTimeout(finish, 1500);
        this.disposeAnimation = () => {
            stopWaiting();
            animation?.dispose();
        };
        observer.observe(viewport, { childList: true, subtree: true });
        motion.addEventListener("change", onMotion);
        animation?.hold(viewport);
        return true;
    }

    private stopListWait() {
        this.clearListWait?.();
        this.clearListWait = undefined;
        this.waiting = undefined;
    }

    private beginListWait(commit: Commit) {
        const initialTop = window.scrollY;
        let userScrolled = false;
        const onScroll = () => {
            if (window.scrollY !== initialTop) userScrolled = true;
        };
        window.addEventListener("scroll", onScroll, { passive: true });
        const timer = window.setTimeout(() => {
            if (this.waiting !== commit) return;
            // Even without a visual transition, reveal the available list.
            commit.visual?.animation.dispose();
            commit.visual = undefined;
            this.listReady();
        }, 1500);
        this.clearListWait = () => {
            window.clearTimeout(timer);
            window.removeEventListener("scroll", onScroll);
        };
        commit.userScrolled = () =>
            userScrolled || window.scrollY !== initialTop;
    }

    private holdSlide(
        viewport: HTMLElement,
        animation: ReturnType<typeof capturePageSlide>,
    ) {
        animation.hold(viewport);
        this.disposeAnimation = animation.dispose;
    }

    listReady = () => {
        const commit = this.waiting;
        const viewport = this.contentViewport();
        if (!commit || !viewport || this.path() !== commit.request.path) return;
        const userScrolled = commit.userScrolled?.();
        this.stopListWait();
        const { selection, center, history } = commit.request;
        const card =
            center &&
            Array.from(
                viewport.querySelectorAll<HTMLElement>("[data-room-list-card]"),
            ).find(
                (element) => element.dataset.roomListCard === selection?.roomId,
            );
        if (!userScrolled) {
            if (card) centerRoomListCard(card);
            else
                window.scrollTo({
                    top: history?.top ?? selection?.scrollTop ?? 0,
                    behavior: "instant",
                });
        }
        this.play(commit);
    };

    private play({ request, visual }: Commit) {
        this.clearVisual();
        const viewport = this.contentViewport();
        if (!viewport || !visual || prefersReducedMotion()) {
            visual?.animation.dispose();
            return;
        }
        const { animation } = visual;
        const finish = () => {
            if (this.disposeAnimation === animation.dispose) this.clearVisual();
        };
        this.disposeAnimation = animation.dispose;
        if (visual.kind === "slide") {
            visual.animation.play(viewport, request.direction, finish);
        } else {
            const target = morphTarget(viewport, visual.animation.key);
            if (target) visual.animation.play(viewport, target, finish);
            else finish();
        }
    }

    render() {
        return (
            <RoomNavigationContext.Provider value={this}>
                {this.props.children}
            </RoomNavigationContext.Provider>
        );
    }
}
