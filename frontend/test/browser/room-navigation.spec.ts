import { expect, test, type Page } from "@playwright/test";
import { getRoomPath, type RoomSubroute } from "../../lib/room/urls";
import { fixtureRoomAddress } from "./room-app/room-address";

type Frame = {
    timestamp: number;
    pathname: string;
    scroll: number;
    overlay: string | null;
    origin: number | null;
    clip: string | null;
    header: number | null;
    sidebar: { x: number; y: number } | null;
    snapshotContainsChrome: boolean;
    insideContentViewport: boolean;
    selectedAboveNeighbor?: boolean;
    layers: { x: number; y: number; contentY: number; height: number }[];
};

const feed = "http://127.0.0.1:3102/latest";
const roomPath = (id: number, mode?: RoomSubroute) =>
    getRoomPath(fixtureRoomAddress("room-" + id), mode);
const roomUrl = (id: number, mode?: RoomSubroute) =>
    new URL(roomPath(id, mode), feed).href;
type TransitionWindow = Window & {
    roomTransitions: { pathname: string; mode: string; target?: string }[];
};

async function openList(
    page: Page,
    {
        path = "/latest",
        waitForViewer = () =>
            new Promise<void>((resolve) => setTimeout(resolve, 170)),
    } = {},
) {
    await page.addInitScript(() => {
        const windowWithTransitions = window as unknown as TransitionWindow;
        windowWithTransitions.roomTransitions = [];
        new MutationObserver((records) => {
            for (const record of records) {
                if (
                    record.type === "attributes" &&
                    record.target instanceof HTMLElement &&
                    record.target.hasAttribute("data-navigation-morphing")
                ) {
                    windowWithTransitions.roomTransitions.push({
                        pathname: location.pathname,
                        mode: "morph",
                        target: record.target.dataset.navigationMorphTarget,
                    });
                }
                for (const node of record.addedNodes) {
                    if (
                        !(node instanceof HTMLElement) ||
                        !node.dataset.roomNavigationOverlay
                    )
                        continue;
                    windowWithTransitions.roomTransitions.push({
                        pathname: location.pathname,
                        mode: node.dataset.roomNavigationOverlay,
                    });
                }
            }
        }).observe(document, {
            childList: true,
            subtree: true,
            attributeFilter: ["data-navigation-morphing"],
        });
    });
    await page.route("**/api/room-list-viewer", async (route) => {
        if (route.request().isNavigationRequest()) return route.continue();
        await waitForViewer();
        await route.fulfill({
            json: {
                currentUser: { id: "fixture", email: null, displayName: null },
                ownedRoomIds: Array.from({ length: 85 }, (_, i) => "room-" + i),
                savedRoomIds: [],
            },
        });
    });
    // Navigation fixtures do not provide a real mastery API. Keep the
    // unrelated optional lookup off the dev server; dedicated mastery tests
    // exercise success, failures and recovery independently.
    await page.route("**/api/room-mastery", (route) =>
        route.fulfill({
            json: { userId: "fixture", mastery: {} },
        }),
    );
    await page.goto(new URL(path, feed).href);
    await expect(
        page.getByRole("button", { name: "ユーザー", exact: true }),
    ).toBeVisible();
}

const card = (page: Page, id: number) =>
    page.locator(`[data-room-list-card="room-${id}"]`);
const overlay = (page: Page) => page.locator("[data-room-navigation-overlay]");

async function sample(page: Page, overlap?: { selected: number }) {
    await page.evaluate((overlap) => {
        const state = window as typeof window & {
            roomFrames: Frame[];
            roomFrameId: number;
        };
        cancelAnimationFrame(state.roomFrameId);
        state.roomFrames = [];
        const frame = (timestamp: number) => {
            const overlay = document.querySelector<HTMLElement>(
                "[data-room-navigation-overlay]",
            );
            const header = document.querySelector(
                "[data-site-frame] > [data-navigation-header]",
            );
            const sidebar = document
                .querySelector("[data-sidebar-navigation]")
                ?.getBoundingClientRect();
            const morphLayer =
                overlay?.dataset.roomNavigationOverlay === "morph"
                    ? overlay.children[1]
                    : undefined;
            let selectedAboveNeighbor: boolean | undefined;
            if (overlap && morphLayer) {
                // Measure the live transformed destination, not an outgoing
                // snapshot or an arbitrarily chosen neighboring card.
                const selected = document.querySelector<HTMLElement>(
                    `[data-room-list-card="room-${overlap.selected}"] .room-card-surface[data-navigation-morphing]:not([inert] *)`,
                );
                if (
                    selected &&
                    Number(getComputedStyle(selected).opacity) > 0
                ) {
                    const moving = selected.getBoundingClientRect();
                    const neighbors = document.querySelectorAll<HTMLElement>(
                        ".room-card-surface:not([inert] *)",
                    );
                    for (const neighbor of neighbors) {
                        if (neighbor === selected) continue;
                        const lower = neighbor.getBoundingClientRect();
                        const left = Math.max(moving.left, lower.left, 0);
                        const top = Math.max(moving.top, lower.top, 0);
                        const right = Math.min(
                            moving.right,
                            lower.right,
                            window.innerWidth,
                        );
                        const bottom = Math.min(
                            moving.bottom,
                            lower.bottom,
                            window.innerHeight,
                        );
                        if (right - left <= 8 || bottom - top <= 8) continue;
                        const selectedPointer = selected.style.pointerEvents;
                        const neighborPointer = neighbor.style.pointerEvents;
                        selected.style.pointerEvents =
                            neighbor.style.pointerEvents = "auto";
                        try {
                            // Check interior points to avoid clipped/rounded edges.
                            for (const fraction of [0.25, 0.5, 0.75]) {
                                const hits = document.elementsFromPoint(
                                    left + (right - left) * fraction,
                                    top + (bottom - top) * fraction,
                                );
                                if (
                                    !hits.includes(selected) ||
                                    !hits.includes(neighbor)
                                )
                                    continue;
                                const above =
                                    hits.indexOf(selected) <
                                    hits.indexOf(neighbor);
                                selectedAboveNeighbor =
                                    (selectedAboveNeighbor ?? true) && above;
                            }
                        } finally {
                            selected.style.pointerEvents = selectedPointer;
                            neighbor.style.pointerEvents = neighborPointer;
                        }
                    }
                }
            }
            state.roomFrames.push({
                timestamp,
                selectedAboveNeighbor,
                pathname: location.pathname,
                scroll: window.scrollY,
                overlay: overlay?.dataset.roomNavigationOverlay ?? null,
                origin:
                    overlay?.children[1]?.getBoundingClientRect().top ?? null,
                clip:
                    overlay && overlay.dataset.roomNavigationOverlay === "morph"
                        ? getComputedStyle(
                              overlay.children[1].firstElementChild!,
                          ).clipPath
                        : null,
                header: header?.getBoundingClientRect().top ?? null,
                sidebar: sidebar ? { x: sidebar.x, y: sidebar.y } : null,
                snapshotContainsChrome: Boolean(
                    overlay?.querySelector(
                        "[data-navigation-header], [data-sidebar-navigation]",
                    ),
                ),
                insideContentViewport: Boolean(
                    overlay?.parentElement?.matches(
                        "[data-navigation-viewport]",
                    ),
                ),
                layers: Array.from(
                    overlay?.querySelectorAll(".room-navigation-slide-layer") ??
                        [],
                ).map((layer) => {
                    const rect = layer.getBoundingClientRect();
                    return {
                        x: rect.x,
                        y: rect.y,
                        contentY:
                            layer.firstElementChild!.getBoundingClientRect().y,
                        height: rect.height,
                    };
                }),
            });
            state.roomFrameId = requestAnimationFrame(frame);
        };
        state.roomFrameId = requestAnimationFrame(frame);
    }, overlap);
    return () =>
        page.evaluate(() => {
            const state = window as typeof window & {
                roomFrames: Frame[];
                roomFrameId: number;
            };
            cancelAnimationFrame(state.roomFrameId);
            return state.roomFrames;
        });
}

async function finish(
    page: Page,
    path: string,
    mode: "slide" | "morph",
    target?: string,
) {
    await expect(page).toHaveURL(new URL(path, feed).href);
    await page.waitForFunction(
        ({ path, mode, target }) =>
            (window as unknown as TransitionWindow).roomTransitions.some(
                (entry) =>
                    entry.pathname === path &&
                    entry.mode === mode &&
                    (!target || entry.target === target),
            ),
        { path, mode, target },
        { timeout: 5_000 },
    );
    await expect(overlay(page)).toHaveCount(0);
    await page.evaluate(() => {
        (window as unknown as TransitionWindow).roomTransitions.length = 0;
    });
}

async function expectCentered(page: Page, id: number) {
    const delta = await card(page, id).evaluate((element) => {
        const r = element.getBoundingClientRect();
        const screen = window.visualViewport!;
        const expected = Math.max(
            0,
            Math.min(
                window.scrollY +
                    r.top +
                    r.height / 2 -
                    screen.height / 2 -
                    screen.offsetTop,
                document.documentElement.scrollHeight - window.innerHeight,
            ),
        );
        return Math.abs(expected - window.scrollY);
    });
    expect(delta).toBeLessThanOrEqual(1);
}

function expectLiveChrome(frames: Frame[]) {
    // CI may sample only two frames of a short transition under load.
    // Still require multiple frames and verify the chrome in every sample.
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const first = frames[0];
    for (const frame of frames) {
        expect(frame.snapshotContainsChrome).toBe(false);
        expect(frame.insideContentViewport).toBe(true);
        expect(frame.header).toBe(first.header);
        expect(frame.sidebar).toEqual(first.sidebar);
    }
}

function expectSlide(frames: Frame[], destinationTop: number) {
    const playing = frames.filter((frame) => frame.layers.length === 2);
    expectLiveChrome(playing);
    const start = playing[0];
    expect(new Set(playing.map((frame) => Math.round(frame.scroll)))).toEqual(
        new Set([Math.round(destinationTop)]),
    );
    for (const frame of playing) {
        frame.layers.forEach((layer, index) => {
            expect(layer.y).toBe(start.layers[index].y);
            expect(layer.contentY).toBe(start.layers[index].contentY);
            expect(layer.height).toBeLessThanOrEqual(900);
        });
    }
    expect(
        playing.some(
            (frame) => Math.abs(frame.layers[0].x - start.layers[0].x) > 5,
        ),
    ).toBe(true);
}

for (const [name, viewport] of [
    ["desktop", { width: 1360, height: 900 }],
    ["mobile", { width: 390, height: 760 }],
] as const) {
    test.describe(name, () => {
        test.use({
            viewport,
            isMobile: name === "mobile",
            hasTouch: name === "mobile",
        });

        test("morphs from a searched list, centers before the reverse morph and survives back/forward", async ({
            page,
        }) => {
            // Four navigations, including two extended animation sampling windows,
            // can exhaust the default total budget on a loaded CI runner.
            // Individual URL and overlay assertions retain their existing deadlines.
            test.setTimeout(60_000);
            await openList(page, { path: "/mine" });
            const search = page.getByRole("textbox", { name: "セットを検索" });
            await search.fill("Match");
            await expect(card(page, 0)).toHaveCount(0);
            await card(page, 45).scrollIntoViewIfNeeded();
            await card(page, 45).evaluate((el) =>
                el.scrollIntoView({ block: "center", behavior: "instant" }),
            );
            const from = await card(page, 45).boundingBox();
            const top = await page.evaluate(() => window.scrollY);
            await page
                .locator("[data-navigation-header]")
                .evaluate((el) =>
                    el.setAttribute("data-test-persistent-header", "true"),
                );
            // Keep the observation window long enough in both directions.
            // WebKit on CI may deliver just one rAF during a 400ms morph.
            // Only this browser test overrides the design tokens.
            await page.evaluate(() => {
                document.documentElement.style.setProperty(
                    "--etb-slide-duration",
                    "1600ms",
                );
                document.documentElement.style.setProperty(
                    "--etb-slide-easing",
                    "linear",
                );
            });
            const readEntry = await sample(page);
            await card(page, 45).locator(".room-card-link").click();
            await finish(page, roomPath(45), "morph");
            await expect(
                page.locator("[data-navigation-header]"),
            ).toHaveAttribute("data-test-persistent-header", "true");
            await expect(
                page.locator('[data-sidebar-navigation] a[href="/mine"]'),
            ).toBeVisible();
            const enter = await readEntry();
            const playing = enter.filter((frame) => frame.overlay === "morph");
            expectLiveChrome(playing);
            expect(Math.abs(playing[0].origin! - from!.y)).toBeLessThan(35);
            expect(playing.every((frame) => frame.scroll === 0)).toBe(true);
            expect(
                enter
                    .filter((frame) => frame.pathname === "/mine")
                    .every((frame) => frame.scroll === top),
            ).toBe(true);

            // Retain the longer observation window for the overlap assertion.
            const readReturn = await sample(page, { selected: 45 });
            try {
                await page
                    .getByRole("link", { name: "戻る", exact: true })
                    .click();
                await finish(page, "/mine", "morph");
            } finally {
                await page.evaluate(() => {
                    document.documentElement.style.removeProperty(
                        "--etb-slide-duration",
                    );
                    document.documentElement.style.removeProperty(
                        "--etb-slide-easing",
                    );
                });
            }
            await expect(search).toHaveValue("Match");
            await expectCentered(page, 45);
            const resolvedTop = await page.evaluate(() => window.scrollY);
            const returning = (await readReturn()).filter(
                (frame) => frame.overlay === "morph",
            );
            expectLiveChrome(returning);
            expect(
                returning.every((frame) => frame.scroll === resolvedTop),
            ).toBe(true);
            expect(returning[0].clip).toMatch(/^inset\(/);
            const overlapping = returning.flatMap(
                (frame) => frame.selectedAboveNeighbor ?? [],
            );
            expect(overlapping.length).toBeGreaterThan(0);
            expect(overlapping).not.toContain(false);
            await expect(
                page.locator("[data-navigation-morphing]"),
            ).toHaveCount(0);
            // The destination was revealed by the morph, so removing its
            // overlay must not trigger a second entrance animation.
            await expect(card(page, 45)).toHaveAttribute(
                "data-navigation-appear-consumed",
                "",
            );
            await expect(card(page, 45)).toHaveCSS("animation-name", "none");
            await expect(card(page, 45)).toHaveCSS("opacity", "1");

            await page.evaluate(() => history.forward());
            await finish(page, roomPath(45), "morph");
            expect(await page.evaluate(() => window.scrollY)).toBe(0);
            await page.evaluate(() => history.back());
            await finish(page, "/mine", "morph");
            await expect(search).toHaveValue("Match");
            await expectCentered(page, 45);
        });

        test("slides from the searched list into a slow editor and returns without vertical motion", async ({
            page,
        }) => {
            test.setTimeout(60_000);
            await openList(page, { path: "/mine" });
            // As with the morph test, give WebKit enough time to sample
            // actual movement under CI load without weakening the assertions.
            await page.evaluate(() => {
                document.documentElement.style.setProperty(
                    "--etb-slide-duration",
                    "1600ms",
                );
                document.documentElement.style.setProperty(
                    "--etb-slide-easing",
                    "linear",
                );
            });
            const search = page.getByRole("textbox", { name: "セットを検索" });
            await search.fill("Match");
            await card(page, 47).scrollIntoViewIfNeeded();
            await expect(card(page, 63)).toBeAttached();
            await card(page, 63).evaluate((el) =>
                el.scrollIntoView({ block: "center", behavior: "instant" }),
            );
            const top = await page.evaluate(() => window.scrollY);
            const readEntry = await sample(page);
            await card(page, 63)
                .getByRole("link", { name: "セットを編集" })
                .click();
            await finish(page, roomPath(63, "edit"), "slide");
            const frames = await readEntry();
            const waiting = frames.filter(
                (frame) => frame.pathname === "/mine",
            );
            expect(
                waiting.at(-1)!.timestamp - waiting[0].timestamp,
            ).toBeGreaterThan(500);
            expect(waiting.every((frame) => frame.scroll === top)).toBe(true);
            expectSlide(frames, 0);
            await expect(page.locator("[data-sidebar-navigation]")).toHaveCount(
                0,
            );

            const readReturn = await sample(page);
            await page
                .getByRole("button", { name: "Return from editor" })
                .click();
            await finish(page, "/mine", "slide");
            await expect(search).toHaveValue("Match");
            await expectCentered(page, 63);
            expectSlide(
                await readReturn(),
                await page.evaluate(() => window.scrollY),
            );
        });

        test("restores a long detail's exact scroll and clamps a short room's list return", async ({
            page,
        }) => {
            await openList(page);
            await card(page, 0).locator(".room-card-link").click();
            await finish(page, roomPath(0), "morph");
            await page.getByRole("link", { name: "戻る", exact: true }).click();
            await finish(page, "/latest", "morph");
            await expectCentered(page, 0);
            if (name === "desktop")
                expect(await page.evaluate(() => window.scrollY)).toBe(0);

            await card(page, 10).locator(".room-card-link").click();
            await finish(page, roomPath(10), "morph");
            const edit = page.getByRole("link", { name: "Edit detail" });
            await page.evaluate(() =>
                window.scrollTo({
                    top: document.documentElement.scrollHeight,
                    behavior: "instant",
                }),
            );
            await expect(edit).toBeInViewport();
            const detailTop = await page.evaluate(() => window.scrollY);
            expect(detailTop).toBeGreaterThan(4000);
            const readEntry = await sample(page);
            await edit.click();
            await finish(page, roomPath(10, "edit"), "slide");
            expectSlide(await readEntry(), 0);
            const readReturn = await sample(page);
            await page.evaluate(() => history.back());
            await finish(page, roomPath(10), "slide");
            expect(await page.evaluate(() => window.scrollY)).toBe(detailTop);
            expectSlide(await readReturn(), detailTop);
        });

        test("clamps a return at the actual end of a searched list", async ({
            page,
        }) => {
            await openList(page, { path: "/mine" });
            // Remove Shell's generous bottom padding to exercise a layout
            // where a last card physically cannot reach the viewport center.
            await page.addStyleTag({
                content:
                    "[data-navigation-shell-width]:has(> [data-room-list]) { padding-bottom: 0; }",
            });
            await page
                .getByRole("textbox", { name: "セットを検索" })
                .fill("Other");
            await card(page, 46).scrollIntoViewIfNeeded();
            await expect(card(page, 84)).toBeAttached();
            await page.evaluate(() =>
                window.scrollTo({
                    top: document.documentElement.scrollHeight,
                    behavior: "instant",
                }),
            );
            await card(page, 84).locator(".room-card-link").click();
            await finish(page, roomPath(84), "morph");
            const readReturn = await sample(page);
            await page.getByRole("link", { name: "戻る", exact: true }).click();
            await finish(page, "/mine", "morph");
            const scroll = await page.evaluate(() => ({
                top: window.scrollY,
                max: document.documentElement.scrollHeight - window.innerHeight,
            }));
            expect(scroll.top).toBeGreaterThan(0);
            expect(Math.abs(scroll.max - scroll.top)).toBeLessThanOrEqual(1);
            const playing = (await readReturn()).filter(
                (frame) => frame.overlay === "morph",
            );
            expectLiveChrome(playing);
            expect(playing.every((frame) => frame.scroll === scroll.top)).toBe(
                true,
            );
        });
    });
}

test("supersedes a slow editor navigation and accepts a back action during a slide", async ({
    page,
}) => {
    await openList(page);
    await card(page, 0).getByRole("link", { name: "セットを編集" }).click();
    await card(page, 1).locator(".room-card-link").click();
    await finish(page, roomPath(1), "morph");
    await page.getByRole("link", { name: "Edit detail" }).click();
    await expect(overlay(page)).toHaveAttribute(
        "data-room-navigation-overlay",
        "slide",
    );
    await page
        .getByRole("button", { name: "Return from editor" })
        .evaluate((button: HTMLButtonElement) => button.click());
    await finish(page, roomPath(1), "slide");
    await expect(overlay(page)).toHaveCount(0);
});

test("a slow viewer response cannot move the list after the outgoing cover times out", async ({
    page,
}) => {
    let returning = false;
    const viewer = Promise.withResolvers<void>();
    await openList(page, {
        waitForViewer: () => (returning ? viewer.promise : Promise.resolve()),
    });
    await card(page, 20).getByRole("link", { name: "セットを編集" }).click();
    await finish(page, roomPath(20, "edit"), "slide");

    returning = true;
    await page.getByRole("button", { name: "Return from editor" }).click();
    await expect(page).toHaveURL(/\/latest$/);
    await expect(page.locator("[data-room-list]")).toHaveAttribute(
        "data-room-list",
        "pending",
    );
    await expect(overlay(page)).toHaveCount(0);
    await expectCentered(page, 20);
    const top = await page.evaluate(() => window.scrollY);

    viewer.resolve();
    await expect(page.locator("[data-room-list]")).toHaveAttribute(
        "data-room-list",
        "ready",
    );
    expect(await page.evaluate(() => window.scrollY)).toBe(top);
    await expect(overlay(page)).toHaveCount(0);
});

test("the whole room card opens the detail and its independent copy button remains local", async ({
    page,
}) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
            value: {
                writeText: async (text: string) => {
                    document.body.dataset.copiedRoom = text;
                },
            },
        });
    });
    await openList(page);
    const room = card(page, 0);
    const copy = room.getByRole("button", { name: "セットのリンクをコピー" });
    const surface = room.locator(".room-card-surface");
    await copy.hover();
    await page.mouse.down();
    await expect(surface).toHaveCSS("transform", "none");
    await page.mouse.up();
    await expect(page.locator("body")).toHaveAttribute(
        "data-copied-room",
        /\/room-0$/,
    );
    await expect(page).toHaveURL(/\/latest$/);

    // This point is on the outer article, away from text and action buttons.
    await room.hover({ position: { x: 5, y: 8 } });
    await page.mouse.down();
    await expect
        .poll(() =>
            surface.evaluate(
                (element) =>
                    new DOMMatrix(getComputedStyle(element).transform).a,
            ),
        )
        .toBeCloseTo(0.95);
    await page.mouse.up();
    await finish(page, roomPath(0), "morph");
});

test("reduced motion keeps the same scrolling policy", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openList(page);
    await card(page, 20).scrollIntoViewIfNeeded();
    await card(page, 20).locator(".room-card-link").click();
    await expect(page).toHaveURL(roomUrl(20));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/latest$/);
    await expectCentered(page, 20);
    await card(page, 20).getByRole("link", { name: "セットを編集" }).click();
    await expect(page).toHaveURL(roomUrl(20, "edit"));
    await expect(page.locator("[data-sidebar-navigation]")).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.getByRole("button", { name: "Return from editor" }).click();
    await expect(page).toHaveURL(/\/latest$/);
    await expect(page.locator("[data-room-list]")).toHaveAttribute(
        "data-room-list",
        "ready",
    );
    await expectCentered(page, 20);
    expect(
        await page.evaluate(
            () => (window as unknown as TransitionWindow).roomTransitions,
        ),
    ).toEqual([]);
});

test("a pending editor return keeps the live sidebar outside the outgoing cover", async ({
    page,
}) => {
    let returning = false;
    const viewer = Promise.withResolvers<void>();
    await openList(page, {
        waitForViewer: () => (returning ? viewer.promise : Promise.resolve()),
    });
    await card(page, 20).getByRole("link", { name: "セットを編集" }).click();
    await finish(page, roomPath(20, "edit"), "slide");

    returning = true;
    await page.getByRole("button", { name: "Return from editor" }).click();
    const cover = overlay(page);
    await expect(cover).toHaveAttribute(
        "data-room-navigation-overlay",
        "slide",
    );
    await expect(cover.locator(".room-navigation-slide-layer")).toHaveCount(1);
    await expect(
        cover.locator("[data-navigation-header], [data-sidebar-navigation]"),
    ).toHaveCount(0);
    const sidebar = page.getByRole("navigation", {
        name: "ページナビゲーション",
    });
    await expect(sidebar).toBeInViewport();
    expect(
        await sidebar.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return element.contains(
                document.elementFromPoint(
                    rect.x + rect.width / 2,
                    rect.y + rect.height / 2,
                ),
            );
        }),
    ).toBe(true);
    viewer.resolve();
    await finish(page, "/latest", "slide");
    await expectCentered(page, 20);
});

test("Escape uses the Shell back control and Return dismisses the QR overlay", async ({
    page,
}) => {
    await openList(page);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/latest$/);

    await card(page, 0).locator(".room-card-link").click();
    await finish(page, roomPath(0), "morph");
    const back = page.getByRole("link", { name: "戻る", exact: true });
    await expect(back).toHaveAttribute("aria-keyshortcuts", "Escape");
    const share = page.getByRole("button", { name: "共有", exact: true });
    const openQr = async () => {
        await share.click();
        await page.getByRole("menuitem", { name: "QRコード" }).click();
    };
    const qrDialog = page.getByRole("dialog", { name: "セットのQRコード" });
    await openQr();
    await expect(qrDialog).toBeVisible();
    await expect(
        qrDialog.getByText(`https://etb.test${roomPath(0)}`, { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(qrDialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/room-0$/);

    await page.evaluate(() => {
        document.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Escape",
                repeat: true,
                bubbles: true,
                cancelable: true,
            }),
        );
        document.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Escape",
                isComposing: true,
                bubbles: true,
                cancelable: true,
            }),
        );
    });
    await expect(page).toHaveURL(/\/room-0$/);
    await openQr();
    await page.keyboard.press("Escape");
    await finish(page, "/latest", "morph");
    await expectCentered(page, 0);
});

test("Escape triggers the editor's custom Shell back control", async ({
    page,
}) => {
    await openList(page);
    await card(page, 20).getByRole("link", { name: "セットを編集" }).click();
    await finish(page, roomPath(20, "edit"), "slide");
    await expect(
        page.getByRole("button", { name: "Return from editor" }),
    ).toHaveAttribute("aria-keyshortcuts", "Escape");
    await page.keyboard.press("Escape");
    await finish(page, "/latest", "slide");
    await expectCentered(page, 20);
});

test("direct room details load the viewer's saved state", async ({ page }) => {
    await page.route("**/api/room-list-viewer", (route) =>
        route.fulfill({
            json: {
                currentUser: { id: "fixture", email: null, displayName: null },
                ownedRoomIds: [],
                savedRoomIds: ["room-0"],
            },
        }),
    );
    await page.goto(roomUrl(0));
    await expect(
        page.getByRole("button", { name: "保存を解除", exact: true }),
    ).toBeEnabled();
});

test("direct room details show save and share side by side", async ({
    page,
}) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
            value: {
                writeText: async (text: string) => {
                    document.body.dataset.copiedRoom = text;
                },
            },
        });
    });
    await page.route("**/api/room-list-viewer", (route) =>
        route.fulfill({
            json: {
                currentUser: { id: "fixture", email: null, displayName: null },
                ownedRoomIds: [],
                savedRoomIds: [],
            },
        }),
    );
    await page.goto(roomUrl(0));
    const save = page.getByRole("button", {
        name: "保存",
        exact: true,
    });
    const share = page.getByRole("button", { name: "共有", exact: true });
    await expect(save).toBeEnabled();
    await expect(share).toHaveAttribute("aria-expanded", "false");
    await expect
        .poll(async () => {
            const saveBox = (await save.boundingBox())!;
            const shareBox = (await share.boundingBox())!;
            return (
                Math.abs(saveBox.y - shareBox.y) <= 1 &&
                shareBox.x >= saveBox.x + saveBox.width
            );
        })
        .toBe(true);

    await share.click();
    const menu = page.getByRole("menu", { name: "共有" });
    await expect(menu.getByRole("menuitem")).toHaveCount(2);
    const link = menu.getByRole("menuitem", { name: "リンク", exact: true });
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("body")).toHaveAttribute(
        "data-copied-room",
        `https://etb.test${roomPath(0)}`,
    );
    await expect(page.getByText("リンクをコピーしました")).toHaveCount(1);
    await expect(share).toHaveAttribute("aria-expanded", "false");
});

test("direct room details hide saving for a guest", async ({ page }) => {
    await page.route("**/api/room-list-viewer", (route) =>
        route.fulfill({
            json: {
                currentUser: null,
                ownedRoomIds: [],
                savedRoomIds: [],
            },
        }),
    );
    const viewerResponse = page.waitForResponse(
        (response) =>
            response.url().endsWith("/api/room-list-viewer") && response.ok(),
    );
    await page.goto(roomUrl(0));
    await viewerResponse;
    await expect(
        page.getByRole("button", { name: "読み込み中…", exact: true }),
    ).toHaveCount(0);
    await expect(
        page.getByRole("button", { name: "保存", exact: true }),
    ).toHaveCount(0);
    await expect(
        page.getByRole("button", { name: "保存を解除", exact: true }),
    ).toHaveCount(0);
    const share = page.getByRole("button", { name: "共有", exact: true });
    await expect(share).toHaveAttribute("aria-expanded", "false");
    await share.click();
    await expect(page.getByRole("menuitem", { name: "リンク" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(share).toBeFocused();
});

test("mobile browse navigation keeps the same sidebar DOM and horizontal offset", async ({
    page,
}) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await openList(page);
    const sidebar = page.locator("[data-sidebar-navigation]");
    const mine = sidebar.getByRole("link", { name: "プロフィール" });
    const saved = sidebar.getByRole("link", { name: "保存済み" });
    await expect(saved).toBeVisible();
    const original = await sidebar.elementHandle();
    if (!original) throw new Error("Missing sidebar");
    // Keep both click targets in view so Playwright does not adjust the sidebar's scroll.
    const offset = await mine.evaluate((link, navigation) => {
        navigation.scrollLeft +=
            link.getBoundingClientRect().left -
            navigation.getBoundingClientRect().left -
            8;
        return navigation.scrollLeft;
    }, original);
    await expect(mine).toBeInViewport({ ratio: 1 });
    await expect(saved).toBeInViewport({ ratio: 1 });
    expect(offset).toBeGreaterThan(0);

    const expectSidebar = async (href: string) => {
        await expect(page).toHaveURL(new URL(href, feed).href);
        await expect(sidebar.locator(`a[href="${href}"]`)).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(
            await original.evaluate(
                (element) =>
                    element ===
                    document.querySelector("[data-sidebar-navigation]"),
            ),
        ).toBe(true);
        await expect
            .poll(() => sidebar.evaluate((element) => element.scrollLeft))
            .toBeCloseTo(offset, 0);
    };

    await mine.click();
    await expectSidebar("/mine");
    await saved.click();
    await expectSidebar("/saved");

    await page.goBack();
    await expectSidebar("/mine");
    await page.goBack();
    await expectSidebar("/latest");
    await page.goForward();
    await expectSidebar("/mine");
    await page.goForward();
    await expectSidebar("/saved");
});

test("related room history still works with reduced motion", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openList(page, { path: roomPath(70) });
    const back = page.getByRole("link", { name: "戻る", exact: true });
    await card(page, 71).locator(".room-card-link").click();
    await expect(page).toHaveURL(roomUrl(71));
    await expect(back).toHaveAttribute("href", roomPath(70));
    await card(page, 72).getByRole("link", { name: "セットを開く" }).click();
    await expect(page).toHaveURL(roomUrl(72));
    await expect(back).toHaveAttribute("href", roomPath(71));
    await back.click();
    await expect(page).toHaveURL(roomUrl(71));
    await expect(back).toHaveAttribute("href", roomPath(70));
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(roomUrl(70));
    await page.goForward();
    await expect(page).toHaveURL(roomUrl(71));
    await expect(back).toHaveAttribute("href", roomPath(70));
    await page.goBack();
    await expect(page).toHaveURL(roomUrl(70));
    expect(
        await page.evaluate(
            () => (window as unknown as TransitionWindow).roomTransitions,
        ),
    ).toEqual([]);
});

test("related room history morphs between the correct cards and restores scroll", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openList(page);
    // RoomGrid renders 24 cards at a time; reveal the third page before opening room 70.
    for (const last of [23, 47]) {
        await card(page, last).evaluate((element) =>
            element.scrollIntoView({ block: "end", behavior: "instant" }),
        );
        await expect(card(page, last + 1)).toBeAttached();
    }
    await expect(card(page, 70)).toBeAttached();
    await card(page, 70).locator(".room-card-link").click();
    await finish(page, roomPath(70), "morph", "room-70");
    const back = page.getByRole("link", { name: "戻る", exact: true });

    await card(page, 71).evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const firstScroll = await page.evaluate(() => window.scrollY);
    expect(firstScroll).toBeGreaterThan(0);
    await card(page, 71).locator(".room-card-link").click();
    await finish(page, roomPath(71), "morph", "room-71");
    await expect(back).toHaveAttribute("href", roomPath(70));

    await card(page, 72).evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const secondScroll = await page.evaluate(() => window.scrollY);
    await card(page, 72).getByRole("link", { name: "セットを開く" }).click();
    await finish(page, roomPath(72), "morph", "room-72");
    await expect(back).toHaveAttribute("href", roomPath(71));

    await back.click();
    await finish(page, roomPath(71), "morph", "room-72");
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(
        secondScroll,
        0,
    );
    await expect(back).toHaveAttribute("href", roomPath(70));
    await page.keyboard.press("Escape");
    await finish(page, roomPath(70), "morph", "room-71");
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(
        firstScroll,
        0,
    );

    await page.goForward();
    await finish(page, roomPath(71), "morph", "room-71");
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(
        secondScroll,
        0,
    );
    await page.goBack();
    await finish(page, roomPath(70), "morph", "room-71");
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(
        firstScroll,
        0,
    );
    await back.click();
    await finish(page, "/latest", "morph", "room-70");
    await expectCentered(page, 70);
});

test("related room back waits for a card behind Suspense", async ({ page }) => {
    await openList(page, { path: roomPath(70) });
    await card(page, 71).evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const scroll = await page.evaluate(() => window.scrollY);
    await card(page, 71).locator(".room-card-link").click();
    await finish(page, roomPath(71), "morph", "room-71");

    await page.evaluate(() => {
        let release!: () => void;
        const ready = new Promise<void>((resolve) => {
            release = resolve;
        });
        window.fixtureRelatedRoomsGate = { roomId: "room-70", ready, release };
    });
    await page.goBack();
    await expect(page.locator("[data-related-rooms-pending]")).toHaveCount(1);
    await expect(card(page, 71)).toHaveCount(0);
    await expect(overlay(page)).toHaveAttribute(
        "data-room-navigation-overlay",
        "morph",
    );
    await page.evaluate(() => window.fixtureRelatedRoomsGate?.release());
    await finish(page, roomPath(70), "morph", "room-71");
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, 0);
});

test("author link morphs into a profile and reverses to the original room", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openList(page, { path: roomPath(10) });
    const profile = "/@fixture_owner.test";
    const key = "profile:fixture_owner.test";
    const author = page.getByRole("link", {
        name: "@fixture_owner.test",
        exact: true,
    });
    const back = page.getByRole("link", { name: "戻る", exact: true });

    await author.click();
    await finish(page, profile, "morph", key);
    await expect(back).toHaveAttribute("href", roomPath(10));
    await back.click();
    await finish(page, roomPath(10), "morph", key);
    await expect(author).toBeVisible();

    await page.goForward();
    await finish(page, profile, "morph", key);
    await expect(back).toHaveAttribute("href", roomPath(10));
    await page.goBack();
    await finish(page, roomPath(10), "morph", key);

    await author.click();
    await finish(page, profile, "morph", key);
    await page.keyboard.press("Escape");
    await finish(page, roomPath(10), "morph", key);
});

test("author link returns to an existing profile visit with the room card morph", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const profile = "/@fixture_owner.test";
    await openList(page, { path: profile });
    const back = page.getByRole("link", { name: "戻る", exact: true });
    await expect(back).toHaveCount(0);

    await card(page, 10).locator(".room-card-link").click();
    await finish(page, roomPath(10), "morph", "room-10");
    await page
        .getByRole("link", { name: "@fixture_owner.test", exact: true })
        .click();
    await finish(page, profile, "morph", "room-10");
    await expect(back).toHaveCount(0);
});
