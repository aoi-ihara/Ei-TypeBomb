/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = readFileSync(
    path.join(__dirname, "../app/(api)/api/room-list-viewer/route.ts"),
    "utf8",
);

function fixture({
    user = null,
    owned = [],
    saved = [],
    failure = false,
    authError = user ? null : { name: "AuthSessionMissingError" },
} = {}) {
    const calls = [];
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
            esModuleInterop: true,
        },
    }).outputText;
    const exports = {};
    vm.runInNewContext(compiled, {
        exports,
        console,
        require(id) {
            if (id === "@/lib/server-console") return { serverError() {} };
            if (id === "next/server") {
                return {
                    NextResponse: {
                        json(body, options = {}) {
                            return {
                                status: options.status ?? 200,
                                headers: options.headers,
                                body,
                            };
                        },
                    },
                };
            }
            if (id === "@/lib/db/server")
                return {
                    createClient: async () => ({
                        auth: {
                            getUser: async () => {
                                calls.push("auth");
                                return { data: { user }, error: authError };
                            },
                        },
                    }),
                };
            if (id === "@/lib/profile/public-profiles") {
                return {
                    getRoomOwnerProfile: async () => ({
                        username: "viewer.profile",
                    }),
                };
            }
            if (id === "@/lib/room/list-queries") {
                return {
                    getOwnedRoomIdsForUser: async (id) => {
                        calls.push("owned:" + id);
                        return failure ? null : owned;
                    },
                    getSavedRoomIdsForUser: async (id) => {
                        calls.push("saved:" + id);
                        return failure ? null : saved;
                    },
                };
            }
            throw Error("Unexpected module: " + id);
        },
    });
    return { route: exports, calls };
}

test("guest sees no account-specific data or ownership queries", async () => {
    const { route, calls } = fixture();
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal(
        response.headers["Cache-Control"],
        "private, no-store, max-age=0",
    );
    assert.equal(response.body.currentUser, null);
    assert.deepEqual([...response.body.ownedRoomIds], []);
    assert.deepEqual([...response.body.savedRoomIds], []);
    assert.deepEqual(calls, ["auth"]);
    assert.equal(route.dynamic, "force-dynamic");
});

test("authenticated user receives only their owned IDs and saved IDs", async () => {
    const user = {
        id: "viewer",
        email: "viewer@example.com",
        displayName: null,
    };
    const { route, calls } = fixture({
        user,
        owned: [{ id: "own-room", userId: "viewer", title: "Not sent" }],
        saved: ["some-public-room"],
    });
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal(
        response.headers["Cache-Control"],
        "private, no-store, max-age=0",
    );
    assert.equal(response.body.currentUser.id, "viewer");
    assert.equal(response.body.currentUser.username, "viewer.profile");
    assert.deepEqual([...response.body.ownedRoomIds], ["own-room"]);
    assert.deepEqual([...response.body.savedRoomIds], ["some-public-room"]);
    assert.equal(JSON.stringify(response.body).includes("Not sent"), false);
    assert.deepEqual(
        calls.sort(),
        ["auth", "owned:viewer", "saved:viewer"].sort(),
    );
});

test("auth failures never masquerade as a verified guest", async () => {
    for (const authError of [
        { name: "AuthRetryableFetchError", status: 503 },
        { name: "AuthApiError", status: 429 },
        null, // malformed successful response without a user
    ]) {
        const { route, calls } = fixture({ authError });
        const response = await route.GET();
        assert.equal(response.status, 503);
        assert.equal(
            response.headers["Cache-Control"],
            "private, no-store, max-age=0",
        );
        assert.equal(response.body.currentUser, undefined);
        assert.deepEqual(calls, ["auth"]);
    }
});

test("failed private DB lookups fail closed and are never CDN cached", async () => {
    const { route } = fixture({ user: { id: "viewer" }, failure: true });
    const response = await route.GET();
    assert.equal(response.status, 503);
    assert.equal(
        response.headers["Cache-Control"],
        "private, no-store, max-age=0",
    );
    assert.equal(response.body.currentUser, undefined);
});

test("public feeds are ISR pages and never await personalized room list data", () => {
    for (const page of ["page.tsx", "latest/page.tsx"]) {
        const pathToPage = path.join(__dirname, "../app/(browse)/", page);
        const code = readFileSync(pathToPage, "utf8");
        assert.match(code, /export const dynamic = "force-static"/);
        assert.match(code, /export const revalidate = 3600/);
        assert.match(code, /getPublicRooms\(\{ failOnError: true \}\)/);
        assert.match(code, /deferViewer/);
        assert.doesNotMatch(
            code,
            /getRoomListData|getUserDetails|searchParams/,
        );
    }
    const client = readFileSync(
        path.join(__dirname, "../components/rooms/RoomList.tsx"),
        "utf8",
    );
    const provider = readFileSync(
        path.join(__dirname, "../components/rooms/RoomListViewerProvider.tsx"),
        "utf8",
    );
    const layout = readFileSync(
        path.join(__dirname, "../app/layout.tsx"),
        "utf8",
    );
    const frame = readFileSync(
        path.join(__dirname, "../components/layout/SiteFrame.tsx"),
        "utf8",
    );
    assert.match(frame, /<RoomListViewerProvider>/);
    const browseLayout = readFileSync(
        path.join(__dirname, "../app/(browse)/layout.tsx"),
        "utf8",
    );
    assert.match(browseLayout, /<RoomBrowser>\{children\}<\/RoomBrowser>/);
    assert.doesNotMatch(browseLayout, /cookies\(|headers\(|getUser/);
    assert.doesNotMatch(client, /<RoomBrowser/);
    assert.match(client, /useRoomListViewer\(\)/);
    assert.match(
        client,
        /if \(deferViewer\) \{\s*ensureLoaded\(\);\s*\} else \{\s*reconcile\(/,
    );
    assert.match(layout, /<SiteFrame>\{children\}<\/SiteFrame>/);
    assert.doesNotMatch(layout + frame, /cookies\(|headers\(|getUser/);
    assert.match(provider, /fetch\("\/api\/room-list-viewer"/);
    assert.match(provider, /cache: "no-store"/);
    assert.match(provider, /requestRef\.current/);
    assert.match(provider, /ownedRoomIds/);
});

test("room invalidation targets the unified canonical and legacy App Router pages", () => {
    const calls = [];
    const exports = {};
    const source = readFileSync(
        path.join(__dirname, "../lib/room/revalidate.ts"),
        "utf8",
    );
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInNewContext(compiled, {
        exports,
        require(id) {
            if (id === "server-only") return {};
            if (id === "next/cache")
                return { revalidatePath: (...args) => calls.push(args) };
            throw Error("Unexpected module: " + id);
        },
    });

    exports.revalidateRoomContent();
    assert.deepEqual(
        calls.filter(([, type]) => !type).map(([url]) => url),
        ["/", "/latest", "/mine", "/saved"],
    );
    const pages = calls
        .filter(([, type]) => type === "page")
        .map(([pattern]) => pattern);
    assert.deepEqual(
        pages.sort(),
        [
            "/(browse)/[username]",
            "/(browse)/[username]/[link]",
            "/[username]/[link]/(editor)/edit",
            "/[username]/[link]/(game)/offline",
            "/[username]/[link]/(game)/online",
        ].sort(),
    );
    for (const pattern of pages) {
        assert.ok(
            existsSync(
                path.join(__dirname, "../app", pattern.slice(1), "page.tsx"),
            ),
            pattern,
        );
    }
});

test("cookie-bearing feed requests bypass guest ISR", () => {
    const proxy = readFileSync(path.join(__dirname, "../proxy.ts"), "utf8");
    assert.match(proxy, /hasAuthCookie\(request\)/);
    assert.match(proxy, /NextResponse\.rewrite\(destination/);
    assert.match(proxy, /\/viewer-feed-internal/);
    assert.doesNotMatch(proxy, /\/_viewer-feed/);
    for (const page of ["page.tsx", "latest/page.tsx"]) {
        const source = readFileSync(
            path.join(__dirname, "../app/(browse)/viewer-feed-internal", page),
            "utf8",
        );
        assert.match(source, /force-dynamic/);
        assert.match(source, /getRoomListData/);
        assert.doesNotMatch(source, /deferViewer/);
    }
});

test("same-layout sign out clears the shared viewer before redirect and restores it on failure", () => {
    const browser = readFileSync(
        path.join(__dirname, "../components/layout/RoomBrowser.tsx"),
        "utf8",
    );
    const layoutProvider = readFileSync(
        path.join(__dirname, "../components/rooms/RoomListViewerProvider.tsx"),
        "utf8",
    );
    const handler = browser.slice(
        browser.indexOf("const handleSignOut"),
        browser.indexOf("const navigate"),
    );
    const reset = handler.indexOf("viewer.resetToGuest()");
    const signOut = handler.indexOf("await signOut()");
    assert.ok(reset >= 0 && signOut > reset);
    assert.match(handler, /router\.replace\("\/"\)/);
    assert.match(handler, /viewer.restore\(previousSnapshot\)/);
    assert.match(handler, /unstable_rethrow\(error\)/);

    assert.match(handler, /finally \{\s*viewer.finishSignOut\(\)/);
    assert.match(layoutProvider, /resetToGuest[\s\S]+commit\(GUEST\)/);
});

test("public feed auth transitions preserve navbar, header and CTA dimensions", () => {
    const source = readFileSync(
        path.join(__dirname, "../components/rooms/RoomList.tsx"),
        "utf8",
    );
    const browser = readFileSync(
        path.join(__dirname, "../components/layout/RoomBrowser.tsx"),
        "utf8",
    );
    const provider = readFileSync(
        path.join(__dirname, "../components/rooms/RoomListViewerProvider.tsx"),
        "utf8",
    );
    const header = readFileSync(
        path.join(__dirname, "../components/layout/Header.tsx"),
        "utf8",
    );
    const button = readFileSync(
        path.join(__dirname, "../components/ui/Button.tsx"),
        "utf8",
    );

    assert.match(provider, /snapshotRef\.current\.status !== "idle"/);
    assert.match(provider, /resetToGuest/);
    assert.match(source, /snapshot\.status === "idle"/);
    assert.match(browser, /className="invisible pointer-events-none"/);
    // Inspect JSX rather than its formatting, and compare the actual idle and guest buttons.
    const browserAst = ts.createSourceFile(
        "RoomBrowser.tsx",
        browser,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    const viewerActions = browserAst.statements.find(
        (node) =>
            ts.isFunctionDeclaration(node) &&
            node.name?.text === "ViewerActions",
    );
    assert.ok(viewerActions?.body, "ViewerActions must have a body");

    function signInButton(condition) {
        const branch = viewerActions.body.statements.find(
            (node) =>
                ts.isIfStatement(node) &&
                node.expression.getText(browserAst) === condition,
        );
        assert.ok(branch, "Missing viewer state: " + condition);
        const buttons = [];
        function visit(node) {
            if (
                ts.isJsxElement(node) &&
                node.openingElement.tagName.getText(browserAst) === "Button"
            ) {
                buttons.push(node);
            }
            ts.forEachChild(node, visit);
        }
        visit(branch.thenStatement);
        assert.equal(buttons.length, 1, condition);
        const [element] = buttons;
        const props = new Map();
        for (const attribute of element.openingElement.attributes.properties) {
            assert.ok(
                ts.isJsxAttribute(attribute),
                "Sign-in button props must be explicit",
            );
            const name = attribute.name.getText(browserAst);
            const value = attribute.initializer;
            props.set(
                name,
                value && ts.isStringLiteral(value)
                    ? value.text
                    : value?.getText(browserAst),
            );
        }
        const label = element.children
            .map((child) => child.getText(browserAst))
            .join("")
            .trim();
        assert.equal(label, "サインイン", condition);
        assert.equal(props.get("variant"), "text", condition);
        assert.equal(props.get("iconName"), "logIn", condition);
        return props;
    }

    const idleButton = signInButton('status === "idle"');
    const guestButton = signInButton("!currentUser");
    assert.equal(idleButton.has("onClick"), false);
    assert.ok(guestButton.has("onClick"));
    guestButton.delete("onClick");
    assert.deepEqual(
        idleButton,
        guestButton,
        "Idle placeholder and guest button must use identical visual props",
    );
    assert.doesNotMatch(browser, /className="h-(?:9|10) w-28"/);
    // Keep the header dimensions stable without requiring an exact class order.
    assert.match(
        header,
        /<header\s+className="[^"]*\bw-full\b[^"]*\bshrink-0\b[^"]*\bjustify-between\b[^"]*\bpx-4\b[^"]*\bpy-4\b/,
    );
    assert.match(header, /className="flex min-w-0 flex-1 gap-4"/);
    assert.match(
        header,
        /<span className="(?=[^"]*\bmin-w-0\b)(?=[^"]*\btruncate\b)(?=[^"]*\bfont-extrabold\b)[^"]*"/,
    );
    assert.doesNotMatch(header, /min-h-\[|absolute right-4/);
    assert.match(source, /disabled=\{viewerLoading \|\| viewerError\}/);
    // Disabled controls cannot be clicked; loading retains full opacity for its indicator.
    assert.match(button, /disabled=\{disabled\}/);
    assert.match(button, /disabled && "pointer-events-none"/);
    assert.match(button, /disabled && !loading && "opacity-50"/);
});

function viewerProvider({ fetch, toggleSavedRoom } = {}) {
    const compiled = ts.transpileModule(
        readFileSync(
            path.join(
                __dirname,
                "../components/rooms/RoomListViewerProvider.tsx",
            ),
            "utf8",
        ),
        {
            compilerOptions: {
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.CommonJS,
                jsx: ts.JsxEmit.ReactJSX,
            },
        },
    ).outputText;
    const hooks = [];
    let cursor = 0;
    let effect;
    let mounted = false;
    const events = new Map();
    const window = {
        addEventListener(name, fn) {
            events.set(name, fn);
        },
        removeEventListener(name) {
            events.delete(name);
        },
    };
    const document = {
        cookie: "",
        addEventListener() {},
        removeEventListener() {},
    };
    const exports = {};
    vm.runInNewContext(compiled, {
        exports,
        AbortController,
        fetch,
        console,
        window,
        document,
        queueMicrotask,
        require(id) {
            if (id === "@/lib/analytics/client-incidents")
                return { reportClientIncident() {} };
            if (id === "@/lib/room/save") return { toggleSavedRoom };
            if (id === "./RoomMasteryProvider")
                return { RoomMasteryProvider: Symbol() };
            if (id === "@/lib/auth/viewer-change")
                return {
                    VIEWER_AUTH_CHANGE_KEY: "etb:viewer-auth-change",
                    viewerAuthCookies: () => "",
                };
            if (id === "react/jsx-runtime") return { jsx: (_, props) => props };
            if (id === "react")
                return {
                    createContext: () => ({ Provider: Symbol() }),
                    useCallback: (value) => value,
                    useEffect(fn) {
                        effect = fn;
                    },
                    useMemo: (fn) => fn(),
                    useRef(value) {
                        const index = cursor++;
                        hooks[index] ??= { current: value };
                        return hooks[index];
                    },
                    useState(value) {
                        const index = cursor++;
                        if (!(index in hooks)) hooks[index] = value;
                        return [
                            hooks[index],
                            (next) => {
                                hooks[index] =
                                    typeof next === "function"
                                        ? next(hooks[index])
                                        : next;
                            },
                        ];
                    },
                };
            throw Error("Unexpected module: " + id);
        },
    });
    const viewer = () => {
        cursor = 0;
        const value = exports.RoomListViewerProvider({ children: null }).value;
        if (!mounted) {
            mounted = true;
            effect();
        }
        return value;
    };
    viewer.externalAuthChange = () =>
        events.get("storage")?.({ key: "etb:viewer-auth-change" });
    return viewer;
}

const viewerData = (id, savedRoomIds = []) => ({
    currentUser: id ? { id, email: null, displayName: null } : null,
    ownedRoomIds: id ? ["owned-" + id] : [],
    savedRoomIds,
});
const assertSaves = (viewer, expected) =>
    assert.deepEqual([...viewer().snapshot.savedRoomIds], expected);
const nextTick = () => new Promise((resolve) => setImmediate(resolve));

test("fresh personalized routes reconcile a ready guest, identity changes and bookmark reads", () => {
    const viewer = viewerProvider();
    viewer().reconcile(viewerData(null));
    viewer().reconcile(viewerData("one", ["saved"]));
    assert.equal(viewer().snapshot.currentUser.id, "one");
    assertSaves(viewer, ["saved"]);
    viewer().reconcile(viewerData("one", ["external"]));
    assertSaves(viewer, ["external"]);
    viewer().reconcile(viewerData("one", null));
    assertSaves(viewer, ["external"]);
    viewer().reconcile(viewerData("two", ["account-two"]));
    assert.equal(viewer().snapshot.currentUser.id, "two");
    assertSaves(viewer, ["account-two"]);
});

test("server snapshots replace settled bookmarks while only pending edits remain optimistic", async () => {
    let complete;
    const viewer = viewerProvider({
        toggleSavedRoom: () =>
            new Promise((resolve) => {
                complete = resolve;
            }),
    });
    viewer().reconcile(viewerData("one", ["removed"]));
    const attempt = viewer().toggleSaved("one", "pending");
    assertSaves(viewer, ["removed", "pending"]);
    viewer().reconcile(viewerData("one", ["external"]));
    assertSaves(viewer, ["external", "pending"]);
    complete({ error: "failed", saved: false });
    await attempt;
    assertSaves(viewer, ["external"]);

    const success = viewer().toggleSaved("one", "confirmed");
    complete({ error: null, saved: true });
    await success;
    assertSaves(viewer, ["external", "confirmed"]);
    viewer().reconcile(viewerData("one", ["external"]));
    assertSaves(viewer, ["external"]);

    const stale = viewer().toggleSaved("one", "old-user");
    viewer().reconcile(viewerData("two", ["account-two"]));
    complete({ error: null, saved: true });
    assert.equal(await stale, null);
    assertSaves(viewer, ["account-two"]);
});

test("sign-out ignores cached personalized props until fresh auth confirms an identity", async () => {
    let payload = viewerData(null);
    let requests = 0;
    const viewer = viewerProvider({
        fetch: async () => {
            requests++;
            return { ok: true, json: async () => payload };
        },
    });
    const old = viewerData("one", ["private"]);
    viewer().reconcile(old);
    viewer().resetToGuest();
    viewer().reconcile(old);
    assert.equal(requests, 0);
    assertSaves(viewer, []);
    viewer().finishSignOut();
    viewer().reconcile(old);
    viewer().reconcile(old);
    await nextTick();
    assert.equal(requests, 1);
    assert.equal(viewer().snapshot.currentUser, null);
    assertSaves(viewer, []);

    payload = viewerData("two", ["verified"]);
    viewer().reconcile(old);
    await nextTick();
    assert.equal(requests, 2);
    assert.equal(viewer().snapshot.currentUser.id, "two");
    assertSaves(viewer, ["verified"]);
    viewer().reconcile(old);
    assert.equal(viewer().snapshot.currentUser.id, "two");
    await nextTick();
    assert.equal(viewer().snapshot.currentUser.id, "two");
    viewer().reconcile(viewerData("two", ["fresh"]));
    assertSaves(viewer, ["fresh"]);
});

test("failed external verification on reentry exposes retry instead of remaining idle", async () => {
    let fail = true;
    let requests = 0;
    const viewer = viewerProvider({
        fetch: async () => {
            requests++;
            return fail
                ? { ok: false }
                : { ok: true, json: async () => viewerData("new") };
        },
    });
    const leave = viewer().enterBrowse();
    viewer().reconcile(viewerData("old"));
    leave();
    await nextTick();
    viewer.externalAuthChange();
    assert.equal(viewer().snapshot.status, "idle");
    viewer().reconcile(viewerData("old"));
    viewer().ensureLoaded();
    await nextTick();
    assert.equal(requests, 1);
    assert.equal(viewer().snapshot.status, "error");
    assert.equal(viewer().snapshot.currentUser, null);
    fail = false;
    viewer().retry();
    await nextTick();
    assert.equal(viewer().snapshot.currentUser.id, "new");
});

test("external auth changes during sign-out are reverified on success or failure", async () => {
    for (const failed of [true, false]) {
        let finish;
        const viewer = viewerProvider({
            fetch: () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        });
        viewer().reconcile(viewerData("old", ["private"]));
        const previous = viewer().resetToGuest();
        viewer.externalAuthChange();
        assert.equal(viewer().snapshot.currentUser, null);
        if (failed) viewer().restore(previous);
        viewer().finishSignOut();
        assert.equal(viewer().snapshot.status, "idle");
        assert.equal(viewer().snapshot.currentUser, null);
        assert.equal(viewer().authEpoch, 2);
        viewer().reconcile(viewerData("old", ["private"]));
        assert.equal(viewer().snapshot.currentUser, null);
        finish({ ok: true, json: async () => viewerData("new") });
        await nextTick();
        assert.equal(viewer().snapshot.currentUser.id, "new");
        assertSaves(viewer, []);
    }
});

test("room lists and details share the existing directional navigation and Shell width", () => {
    const read = (file) =>
        readFileSync(path.join(__dirname, "..", file), "utf8");
    const browser = read("components/layout/RoomBrowser.tsx");
    const list = read("components/rooms/RoomList.tsx");
    const navigation = read("components/layout/RoomNavigation.tsx");
    const detail = read("components/rooms/detail/RoomPage.tsx");
    const shell = read("components/rooms/detail/RoomDetailShell.tsx");
    const card = read("components/rooms/RoomCard.tsx");
    assert.match(browser, /listBackPath\(pathname\)/);
    assert.match(
        navigation,
        /kind === "list" && listPaths\.has\(entry.path\)\)\s*this.lastListPath = entry.path/,
    );
    assert.match(navigation, /return this.lastListPath/);
    assert.match(list, /size="xlarge"/);
    assert.match(
        detail,
        /<RoomDetailShell title=\{title\} roomId=\{result.id\}>/,
    );
    assert.doesNotMatch(detail, /<RoomBrowser/);
    assert.match(shell, /size="xlarge"/);
    assert.match(shell, /back=\{backHref\}/);
    assert.match(
        card,
        /navigate\?\.\(\s*roomPath,\s+"push",\s+event\.preventDefault,\s+source \? \{ transition: "morph", source \}/,
    );
    assert.match(card, /href=\{roomPath\}\s+navigation="push"/);
    assert.match(
        card,
        /href=\{editPath\}\s+navigation="push"\s+navigationScope="root"/,
    );
});

test("editor links use a persistent root navigation across route groups", () => {
    const read = (file) =>
        readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.match(
        read("app/layout.tsx"),
        /<SiteFrame>\{children\}<\/SiteFrame>/,
    );
    assert.match(
        read("components/layout/SiteFrame.tsx"),
        /<Navigation root>\s*\{children\}\s*<\/Navigation>/,
    );
    assert.match(
        read("components/rooms/detail/PlayRoom.tsx"),
        /href=\{getRoomPath\(room, "edit"\)\}\s+prefetch=\{false\}\s+navigation="push"\s+navigationScope="root"/,
    );
    assert.match(
        read("components/ui/Button.tsx"),
        /useNavigation\(navigationScope\)/,
    );
    assert.doesNotMatch(
        read("components/rooms/editor/EditorClient.tsx"),
        /animateAppear=\{true\}/,
    );
});

test("page morph uses slide timing and retargets the live destination", () => {
    const read = (file) =>
        readFileSync(path.join(__dirname, "..", file), "utf8");
    const morph = read("components/layout/page-morph.ts");
    assert.match(morph, /const \{ timing \} = getSlideMotion\(\)/);
    assert.match(morph, /const next = measure\(\)/);
    assert.match(morph, /clock = createMorphClock\(overlay, timing\)/);
    assert.match(morph, /advanceMorphRect\(current, target, mix, progress\)/);
    assert.doesNotMatch(morph, /restart\(/);
    assert.match(morph, /trackMorphCursorElement\(destination\)/);
    assert.match(read("components/ui/Morph.tsx"), /createMorphClock\(root,/);
});

test("nested navigation releases document state only for the current transition owner", () => {
    const nav = readFileSync(
        path.join(__dirname, "..", "components/layout/Navigation.tsx"),
        "utf8",
    );
    assert.match(
        nav,
        /function releaseDocumentTransition\(request: Request\) \{\s*if \(documentTransition\?\.request !== request\) return;\s*documentTransition = null;/,
    );
    assert.match(
        nav,
        /documentTransition\?\.cancel\(\);\s*documentTransition = \{ request, cancel \};/,
    );
    assert.match(
        nav,
        /releaseDocumentTransition\(request\);\s*node.style.viewTransitionName = "";/,
    );
});

test("page morph crops both outgoing and incoming layers without changing page layout", () => {
    const morph = readFileSync(
        path.join(__dirname, "..", "components/layout/page-morph.ts"),
        "utf8",
    );
    assert.match(
        morph,
        /const origin = intersectMorphRect\(fullOrigin, screenRect\(\)\)/,
    );
    assert.match(morph, /clipToVisible\(oldSource, fullOrigin, origin\)/);
    assert.match(
        morph,
        /let target = intersectMorphRect\(fullTarget, screenRect\(\)\)/,
    );
    assert.match(morph, /clipToVisible\(destination, fullTarget, target\)/);
    assert.match(
        morph,
        /const visible = intersectMorphRect\(next, screenRect\(\)\)/,
    );
    assert.match(morph, /const properties = \[[^\]]*"clip-path"\s*,?\s*\]/);
});

function loadSavedModule(file, dependencies) {
    const exports = {};
    vm.runInNewContext(
        ts.transpileModule(
            readFileSync(path.join(__dirname, "..", file), "utf8"),
            {
                compilerOptions: {
                    target: ts.ScriptTarget.ES2022,
                    module: ts.ModuleKind.CommonJS,
                },
            },
        ).outputText,
        {
            exports,
            console,
            require(id) {
                if (!(id in dependencies))
                    throw Error("Unexpected dependency: " + id);
                return dependencies[id];
            },
        },
    );
    return exports;
}

test("saved-room summary lookup is restricted to saved IDs and current visibility", async () => {
    const calls = [];
    const rows = [
        { id: "public", user_id: "other", visibility: "public" },
        { id: "unlisted", user_id: "other", visibility: "unlisted" },
        { id: "private-other", user_id: "other", visibility: "private" },
        { id: "private-own", user_id: "viewer", visibility: "private" },
    ];
    const query = {
        select(fields) {
            assert.doesNotMatch(fields, /password|items,/);
            return query;
        },
        in(column, ids) {
            calls.push([column, [...ids]]);
            return query;
        },
        async or(filter) {
            calls.push(filter);
            return { data: rows, error: null };
        },
    };
    const { getSavedRoomsForUser } = loadSavedModule(
        "lib/room/list-queries.ts",
        {
            "server-only": {},
            "@/lib/db/server": {
                createAdminClient: async () => ({ from: () => query }),
            },
            "@/lib/server-console": { serverError() {}, serverLog() {} },
            "@/lib/profile/public-profiles": {
                getUsernamesByUserId: async () =>
                    new Map([["other", "other.profile"]]),
            },
        },
    );
    const ids = rows.map((row) => row.id);
    const result = await getSavedRoomsForUser("viewer", ids);
    assert.deepEqual(calls, [
        ["id", ids],
        "visibility.in.(public,unlisted),user_id.eq.viewer",
    ]);
    assert.deepEqual(
        Array.from(result, (room) => room.id),
        ["public", "unlisted", "private-own"],
    );
    assert.equal(result[1].ownerUsername, "other.profile");
});

test("save action respects database authorization and permits unsaving a set that became private", async () => {
    const otherPrivate = { user_id: "other", visibility: "private" };
    for (const [user, room, alreadySaved, allowed, expectedSaved] of [
        [
            "viewer",
            { user_id: "other", visibility: "public" },
            false,
            true,
            true,
        ],
        [
            "viewer",
            { user_id: "other", visibility: "unlisted" },
            false,
            true,
            true,
        ],
        [
            "viewer",
            { user_id: "viewer", visibility: "private" },
            false,
            true,
            true,
        ],
        ["viewer", otherPrivate, false, false, false],
        ["viewer", otherPrivate, true, true, false],
        ["viewer", null, false, false, false],
        [
            null,
            { user_id: "other", visibility: "unlisted" },
            false,
            false,
            false,
        ],
    ]) {
        const writes = [];
        let refreshes = 0;
        const { toggleSavedRoom } = loadSavedModule("lib/room/save.ts", {
            "@/lib/server-console": { serverError() {} },
            "./revalidate": {
                revalidateRoomLists() {
                    refreshes++;
                },
            },
            "@/lib/db/server": {
                createAdminClient: async () => ({
                    async rpc(name, args) {
                        writes.push([name, args.p_user_id, args.p_room_id]);
                        // Model the P0 database trigger and the delete-first RPC.
                        // The actual database authorization is covered by roles_and_rls.sql.
                        if (alreadySaved) return { data: false, error: null };
                        if (
                            !room ||
                            (room.user_id !== user &&
                                room.visibility === "private")
                        )
                            return { data: null, error: { code: "42501" } };
                        return { data: true, error: null };
                    },
                }),
            },
            "./list-queries": {},
            "@/lib/auth/session": { getUser: async () => user },
        });
        const result = await toggleSavedRoom("room");
        assert.equal(result.error === null, allowed);
        assert.equal(result.saved, expectedSaved);
        assert.equal(writes.length, user ? 1 : 0);
        assert.equal(refreshes, allowed ? 1 : 0);
        if (user)
            assert.deepEqual(writes[0], [
                "toggle_ei_typebomb_saved_room",
                user,
                "room",
            ]);
        if (user && !allowed)
            assert.equal(result.error, "このセットは保存できません。");
    }
});

test("pending set creation only navigates from the original list visit", async () => {
    const source = readFileSync(
        path.join(__dirname, "../components/rooms/RoomList.tsx"),
        "utf8",
    );
    const ast = ts.createSourceFile(
        "RoomList.tsx",
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    let handler;
    function visit(node) {
        if (
            ts.isVariableDeclaration(node) &&
            node.name.getText(ast) === "addRoom"
        )
            handler = node.initializer.getText(ast);
        ts.forEachChild(node, visit);
    }
    visit(ast);
    assert.ok(handler);

    for (const scenario of [
        "same",
        "different path",
        "unmounted",
        "new visit",
    ]) {
        let finish;
        const pending = new Promise((resolve) => {
            finish = resolve;
        });
        const calls = [];
        const listVisit = { current: Symbol() };
        const location = { pathname: "/" };
        const searchSelectionRef = {
            current: { keyword: "old", rankedIds: ["old"], fallbackQuery: "" },
        };
        const addRoom = vm.runInNewContext(handler, {
            creating: false,
            viewerLoading: false,
            viewerError: false,
            currentUser: {},
            listVisit,
            searchSelectionRef,
            window: { location, scrollY: 42 },
            createNewRoom: () => pending,
            setCreating() {},
            setCreateError() {},
            startNavigationProgress: () => calls.push("progress"),
            navigation: {
                rememberSelection: (selection) =>
                    calls.push(JSON.parse(JSON.stringify(selection))),
                navigate: (editor) => {
                    calls.push(editor);
                    return true;
                },
            },
            router: { push: (editor) => calls.push(editor) },
        });
        const completion = addRoom();
        searchSelectionRef.current = {
            keyword: "new",
            rankedIds: ["new"],
            fallbackQuery: "",
        };
        if (scenario === "different path") location.pathname = "/latest";
        if (scenario === "unmounted") listVisit.current = null;
        if (scenario === "new visit") listVisit.current = Symbol();
        finish("/@user/new/edit");
        await completion;
        assert.deepEqual(
            calls,
            scenario === "same"
                ? [
                      "progress",
                      {
                          keyword: "new",
                          rankedIds: ["new"],
                          fallbackQuery: "",
                          scrollTop: 42,
                      },
                      "/@user/new/edit",
                  ]
                : [],
            scenario,
        );
    }
});

test("mastery keyset pagination keeps later sets when earlier memory rows are deleted", async () => {
    const user = "00000000-0000-4000-8000-000000000001";
    const first = "00000000-0000-4000-8000-000000000002";
    const second = "00000000-0000-4000-8000-000000000003";
    const item = (n) =>
        "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
    let rows = [
        ...Array.from({ length: 500 }, (_, i) => ({
            room_id: first,
            id: item(i),
        })),
        { room_id: second, id: item(0) },
    ];
    const calls = [];
    const { POST } = loadSavedModule("app/(api)/api/room-mastery/route.ts", {
        "@/lib/server-console": { serverError() {} },
        "next/server": {
            NextResponse: { json: (body, options) => ({ body, ...options }) },
        },
        "@/lib/auth/memory-session": {
            getMemoryAuthStatus: async () => ({ userId: user, error: null }),
        },
        "@/lib/playground/memory-sync-format": { UUID: /^[0-9a-f-]{36}$/ },
        "@/lib/playground/memory": { toMemoryState: (row) => row },
        "@/lib/playground/room-mastery": {
            buildRoomMasteryFromIds: (id, itemIds, memories) => ({
                count: memories.size,
                itemIds,
            }),
        },
        "@/lib/db/server": {
            createClient: async () => ({
                from(table) {
                    assert.equal(table, "item_memory");
                    let cursor;
                    const query = {
                        select() {
                            return query;
                        },
                        eq(column, value) {
                            assert.equal(column, "user_id");
                            assert.equal(value, user);
                            return query;
                        },
                        in(column, ids) {
                            assert.equal(column, "room_id");
                            assert.deepEqual([...ids], [first, second]);
                            return query;
                        },
                        order(column) {
                            calls.push(column);
                            return query;
                        },
                        limit(size) {
                            assert.equal(size, 500);
                            return query;
                        },
                        or(filter) {
                            cursor = filter;
                            return query;
                        },
                        then(resolve) {
                            if (cursor)
                                assert.equal(
                                    cursor,
                                    `room_id.gt.${first},and(room_id.eq.${first},id.gt.${item(499)})`,
                                );
                            const data = rows.slice(0, 500);
                            if (!cursor)
                                rows = rows.filter(
                                    (row) => row.room_id !== first,
                                );
                            resolve({ data, error: null });
                        },
                    };
                    return query;
                },
            }),
            createAdminClient: async () => ({
                from(table) {
                    assert.equal(table, "items");
                    const query = {
                        select(fields) {
                            assert.equal(
                                fields,
                                "room_id, id, source_item_id, rooms!inner(visibility,user_id)",
                            );
                            return query;
                        },
                        in(column, ids) {
                            assert.equal(column, "room_id");
                            assert.deepEqual([...ids], [first, second]);
                            return query;
                        },
                        or(filter, options) {
                            assert.equal(
                                filter,
                                `visibility.in.(public,unlisted),user_id.eq.${user}`,
                            );
                            assert.equal(options.referencedTable, "rooms");
                            return query;
                        },
                        order(column) {
                            assert.ok(["room_id", "id"].includes(column));
                            return query;
                        },
                        limit(size) {
                            assert.equal(size, 500);
                            return query;
                        },
                        then(resolve) {
                            resolve({
                                data: [
                                    {
                                        room_id: second,
                                        id: item(0),
                                        source_item_id: null,
                                    },
                                ],
                                error: null,
                            });
                        },
                    };
                    return query;
                },
            }),
        },
    });
    const result = await POST({
        json: async () => ({ roomIds: [first, second] }),
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.mastery[second].count, 1);
    assert.deepEqual([...result.body.mastery[second].itemIds], [item(0)]);
    assert.equal(
        result.headers["Cache-Control"],
        "private, no-store, max-age=0",
    );
    assert.equal(result.body.mastery[first], undefined);
    assert.deepEqual(calls, ["room_id", "id", "room_id", "id"]);
});

test("guest mastery reads only bounded IDs from currently public sets", async () => {
    const room = "00000000-0000-4000-8000-000000000002";
    const calls = [];
    const { POST } = loadSavedModule("app/(api)/api/room-mastery/route.ts", {
        "@/lib/server-console": { serverError() {} },
        "next/server": {
            NextResponse: { json: (body, options) => ({ body, ...options }) },
        },
        "@/lib/auth/memory-session": {},
        "@/lib/playground/memory-sync-format": { UUID: /^[0-9a-f-]{36}$/ },
        "@/lib/playground/memory": {},
        "@/lib/playground/room-mastery": {},
        "@/lib/db/server": {
            createClient: () => {
                throw Error("guest must not read account memory");
            },
            createAdminClient: async () => ({
                from(table) {
                    assert.equal(table, "items");
                    const query = {
                        select(fields) {
                            assert.equal(
                                fields,
                                "room_id, id, source_item_id, rooms!inner(visibility)",
                            );
                            return query;
                        },
                        in(column, ids) {
                            assert.equal(column, "room_id");
                            assert.deepEqual([...ids], [room]);
                            return query;
                        },
                        eq(column, value) {
                            calls.push([column, value]);
                            return query;
                        },
                        order() {
                            return query;
                        },
                        limit(size) {
                            assert.equal(size, 500);
                            return query;
                        },
                        then(resolve) {
                            resolve({
                                data: [
                                    {
                                        room_id: room,
                                        id: "uuid",
                                        source_item_id: "legacy",
                                    },
                                    {
                                        room_id: room,
                                        id: "native",
                                        source_item_id: null,
                                    },
                                ],
                                error: null,
                            });
                        },
                    };
                    return query;
                },
            }),
        },
    });
    const result = await POST({
        json: async () => ({ roomIds: [room], publicItemsOnly: true }),
    });
    assert.equal(result.status, 200);
    assert.deepEqual(
        [...result.body.itemIdsByRoom[room]],
        ["legacy", "native"],
    );
    assert.deepEqual(calls, [["rooms.visibility", "public"]]);
});

test("personalized server props are never used in an invalidated idle viewer", () => {
    const source = readFileSync(
        path.join(__dirname, "../components/rooms/RoomList.tsx"),
        "utf8",
    );
    const ast = ts.createSourceFile(
        "RoomList.tsx",
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
    const expressions = new Map();
    function visit(node) {
        if (ts.isVariableDeclaration(node) && node.initializer) {
            const name = node.name.getText(ast);
            if (
                ["useServerViewer", "viewerLoading", "viewerError"].includes(
                    name,
                )
            )
                expressions.set(name, node.initializer.getText(ast));
        }
        ts.forEachChild(node, visit);
    }
    visit(ast);
    for (const deferViewer of [false, true]) {
        for (const authEpoch of [0, 1, 2]) {
            for (const status of ["idle", "ready", "error"]) {
                const context = {
                    deferViewer,
                    authEpoch,
                    snapshot: { status },
                };
                context.useServerViewer = vm.runInNewContext(
                    expressions.get("useServerViewer"),
                    context,
                );
                assert.equal(
                    context.useServerViewer,
                    !deferViewer && authEpoch === 0 && status === "idle",
                );
                assert.equal(
                    vm.runInNewContext(
                        expressions.get("viewerLoading"),
                        context,
                    ),
                    status === "idle" && !context.useServerViewer,
                );
                assert.equal(
                    vm.runInNewContext(expressions.get("viewerError"), context),
                    status === "error",
                );
            }
        }
    }
});

test("saved list refreshes server summaries once for a verified replacement account", () => {
    const source = readFileSync(
        path.join(__dirname, "../components/rooms/RoomList.tsx"),
        "utf8",
    );
    assert.match(
        source,
        /view !== "saved"\s*\|\|\s*authEpoch === 0\s*\|\|\s*snapshot\.status !== "ready"/,
    );
    assert.match(
        source,
        /!currentUserId\s*\|\|\s*currentUserId === initialCurrentUser\?\.id/,
    );
    assert.match(
        source,
        /if \(refreshedSavedViewer.current === key\) return;\s*refreshedSavedViewer.current = key;\s*router.refresh\(\);/,
    );
    assert.match(
        source,
        /currentUserId === initialCurrentUser\?\.id\s*\? initialSavedRooms\s*:\s*\[\]/,
    );
});
