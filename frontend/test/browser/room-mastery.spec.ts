import { expect, test } from "@playwright/test";

const feed = "http://127.0.0.1:3102/latest";
const summary = {
    gradient: "linear-gradient(to right, cyan, transparent)",
    progress: { total: 10, masteredNow: 5, masteredAfter3Hours: 3, masteredAfter24Hours: 1 },
};

test("loads mastery only for signed-in viewers, in non-overlapping batches, and rejects another viewer's response", async ({ page }) => {
    let viewerId: string | null = null;
    let responseUser = "viewer-a";
    const batches: string[][] = [];
    await page.route("**/api/room-list-viewer", route => route.fulfill({ json: {
        currentUser: viewerId ? { id: viewerId, email: null, displayName: null } : null,
        ownedRoomIds: [], savedRoomIds: [],
    } }));
    await page.route("**/api/room-mastery", route => {
        const { roomIds, publicItemsOnly } = route.request().postDataJSON() as { roomIds: string[]; publicItemsOnly?: boolean };
        if (publicItemsOnly) return route.fulfill({ json: { itemIdsByRoom: {} } });
        batches.push(roomIds);
        expect(roomIds.length).toBeLessThanOrEqual(24);
        expect(route.request().method()).toBe("POST");
        return route.fulfill({ json: {
            userId: responseUser,
            mastery: roomIds.includes("room-0") ? { "room-0": summary } : {},
        } });
    });

    const bar = page.locator('[data-room-list-card="room-0"]').getByRole("progressbar");
    await page.goto(feed);
    await expect(page.getByRole("button", { name: "サインイン", exact: true })).toBeVisible();
    await expect(bar).toHaveCount(0);
    expect(batches).toHaveLength(0);

    viewerId = "viewer-a";
    await page.reload();
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
    await expect(page.locator('[data-room-list-card="room-1"]').getByRole("progressbar")).toHaveCount(0);
    await page.getByRole("button", { name: "さらに表示", exact: true }).first().scrollIntoViewIfNeeded();
    await expect.poll(() => batches.length).toBeGreaterThan(1);
    const requested = batches.flat();
    expect(new Set(requested).size).toBe(requested.length);

    viewerId = "viewer-b";
    // Simulate an old account response crossing an account change.
    const staleResponse = page.waitForResponse(r => r.url().endsWith("/api/room-mastery"));
    await page.reload();
    await staleResponse;
    await expect(page.getByRole("button", { name: "ユーザー", exact: true })).toBeVisible();
    await expect(bar).toHaveCount(0);

    responseUser = "viewer-b";
    await page.reload();
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
});

test("guest mastery is local, excludes removed items and never shows account storage", async ({ page }) => {
    let viewerId: string | null = null;
    await page.addInitScript(() => {
        const now = new Date().toISOString();
        const memory = { roomId: "room-0", userId: "playground-guest",
            itemId: "known", stability: 8, difficulty: 5, reviewCount: 1, lastReviewedAt: now };
        localStorage.setItem("playground-memory:guest:room-0", JSON.stringify({
            known: memory, removed: { ...memory, itemId: "removed" },
        }));
        localStorage.setItem("playground-memory:guest:room-1", JSON.stringify({
            known: { ...memory, roomId: "room-1", userId: "viewer-a" },
        }));
    });
    await page.route("**/api/room-list-viewer", route => route.fulfill({ json: {
        currentUser: viewerId ? { id: viewerId, email: null, displayName: null } : null,
        ownedRoomIds: [], savedRoomIds: [],
    } }));
    await page.route("**/api/room-mastery", route => {
        const body = route.request().postDataJSON();
        if (body.publicItemsOnly) {
            expect(Object.keys(body).sort()).toEqual(["publicItemsOnly", "roomIds"]);
            expect(body.roomIds.length).toBeLessThanOrEqual(24);
            // All visible batches are requested even when no local memory exists.
            return route.fulfill({ json: { itemIdsByRoom: {
                "room-0": ["known", "new"], "room-1": ["known"],
            } } });
        }
        return route.fulfill({ json: { userId: viewerId, mastery: {} } });
    });
    const bar = page.locator('[data-room-list-card="room-0"]').getByRole("progressbar");
    await page.goto(feed);
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
    await expect(page.locator('[data-room-list-card="room-1"]').getByRole("progressbar")).toHaveCount(0);
    viewerId = "viewer-a";
    await page.reload();
    await expect(page.getByRole("button", { name: "ユーザー", exact: true })).toBeVisible();
    await expect(bar).toHaveCount(0);
    viewerId = null;
    await page.reload();
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
});


for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`mastery bar fades in only when motion is allowed (${reducedMotion})`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion });
        await page.route("**/api/room-list-viewer", route => route.fulfill({ json: {
            currentUser: { id: "viewer-a", email: null, displayName: null },
            ownedRoomIds: [], savedRoomIds: [],
        } }));
        // Observe the CSS animation event without racing the short animation.
        await page.addInitScript(() => {
            document.addEventListener("animationstart", event => {
                if (event.animationName === "roomMasteryFadeIn" && event.target instanceof HTMLElement) {
                    event.target.dataset.testMasteryAnimated = "true";
                }
            });
        });
        await page.route("**/api/room-mastery", route => {
            const { roomIds } = route.request().postDataJSON() as { roomIds: string[] };
            return route.fulfill({ json: {
                userId: "viewer-a",
                mastery: roomIds.includes("room-0") ? { "room-0": summary } : {},
            } });
        });
        await page.goto(feed);
        const bar = page.locator('[data-room-list-card="room-0"]').getByRole("progressbar");
        await expect(bar).toHaveAttribute("aria-valuenow", "50");
        if (reducedMotion === "reduce") {
            await expect(bar).toHaveCSS("animation-name", "none");
            await expect(bar).toHaveCSS("opacity", "1");
        } else {
            await expect(bar).toHaveCSS("animation-name", "roomMasteryFadeIn");
            await expect(bar).toHaveAttribute("data-test-mastery-animated", "true");
            await expect(bar).toHaveCSS("opacity", "1");
        }
        await expect(page.locator('[data-room-list-card="room-1"]').getByRole("progressbar")).toHaveCount(0);
    });
}


test("cross-tab identity change removes old bars and fences a delayed response without reload", async ({ page, context }) => {
    let viewerId = "viewer-a";
    let releaseOld!: () => void;
    const held = new Promise<void>(resolve => { releaseOld = resolve; });
    const delayedIds = new Set<string>();
    let oldPending = false;
    let completedOld = 0;
    let pendingOld = 0;
    let releaseNew!: () => void;
    const newHeld = new Promise<void>(resolve => { releaseNew = resolve; });
    const oldBatches: string[][] = [];
    const newBatches: string[][] = [];
    await page.route("**/api/room-list-viewer", route => route.fulfill({ json: {
        currentUser: { id: viewerId, email: null, displayName: null },
        ownedRoomIds: [], savedRoomIds: [],
    } }));
    await page.route("**/api/room-mastery", async route => {
        const id = viewerId;
        const { roomIds } = route.request().postDataJSON() as { roomIds: string[] };
        if (id === "viewer-a") {
            oldBatches.push(roomIds);
            if (!roomIds.includes("room-0")) {
                oldPending = true;
                pendingOld++;
                for (const roomId of roomIds) delayedIds.add(roomId);
                await held;
            }
        } else {
            newBatches.push(roomIds);
            await newHeld;
        }
        await route.fulfill({ json: { userId: id, mastery: id === "viewer-a"
            ? Object.fromEntries(roomIds.map(roomId => [roomId, summary]))
            : roomIds.includes("room-0") ? { "room-0": { ...summary,
                progress: { total: 10, masteredNow: 2, masteredAfter3Hours: 1, masteredAfter24Hours: 0 } } } : {},
        } }).catch(() => {});
        if (id === "viewer-a" && !roomIds.includes("room-0")) completedOld++;
    });
    await page.goto(feed);
    const bar = page.locator('[data-room-list-card="room-0"]').getByRole("progressbar");
    const cards = page.locator("[data-room-list-card]");
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
    await page.getByRole("button", { name: "さらに表示", exact: true }).first().scrollIntoViewIfNeeded();
    await expect.poll(() => oldPending).toBe(true);
    const before = await cards.count();
    const other = await context.newPage();
    try {
        await other.goto(feed);
        viewerId = "viewer-b";
        await other.evaluate(() => localStorage.setItem("etb:viewer-auth-change", crypto.randomUUID()));
        await expect.poll(() => newBatches.length).toBeGreaterThan(0);
        await expect(bar).toHaveCount(0);
        releaseOld();
        await expect.poll(() => completedOld).toBe(pendingOld);
        await expect(bar).toHaveCount(0);
        for (const id of delayedIds) {
            const card = page.locator(`[data-room-list-card="${id}"]`);
            await expect(card).toHaveCount(1);
            await expect(card.getByRole("progressbar")).toHaveCount(0);
        }
        releaseNew();
        await expect(bar).toHaveAttribute("aria-valuenow", "20");
        await expect.poll(() => newBatches.flat().length).toBeGreaterThanOrEqual(before);
        expect(newBatches.flat()).toContain("room-0");
        for (const id of delayedIds) {
            await expect(page.locator(`[data-room-list-card="${id}"]`).getByRole("progressbar")).toHaveCount(0);
        }
        await expect(page.locator('[data-room-list-card="room-1"]').getByRole("progressbar")).toHaveCount(0);
        expect(await cards.count()).toBeGreaterThanOrEqual(before);
    } finally {
        releaseOld();
        releaseNew();
        await other.close();
    }
});


test("personalized list hides old cards while external auth is reverified and retries on error", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let invalidated = false;
    let verified = false;
    await page.route("**/api/room-list-viewer", async route => {
        if (!invalidated) return route.fulfill({ json: {
            currentUser: { id: "fixture", email: null, displayName: null },
            ownedRoomIds: ["room-0"], savedRoomIds: [],
        } });
        if (!verified) {
            await held;
            return route.fulfill({ status: 503, json: { error: "Unavailable" } });
        }
        return route.fulfill({ json: { currentUser: null, ownedRoomIds: [], savedRoomIds: [] } });
    });
    await page.route("**/api/room-mastery", route => route.fulfill({ json: {
        userId: "fixture", mastery: { "room-0": summary },
    } }));
    await page.goto("http://127.0.0.1:3102/mine");
    const card = page.locator('[data-room-list-card="room-0"]');
    await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    invalidated = true;
    try {
        await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "etb:viewer-auth-change" })));
        await expect(card).toHaveCount(0);
        release();
        const retry = page.getByRole("button", { name: "再読み込み", exact: true });
        await expect(retry).toBeVisible();
        await expect(card).toHaveCount(0);
        verified = true;
        await retry.click();
        await expect(page.getByRole("button", { name: "サインイン", exact: true })).toBeVisible();
        await expect(card).toHaveCount(0);
    } finally {
        release();
    }
});
