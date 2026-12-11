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
        const { roomIds } = route.request().postDataJSON() as { roomIds: string[] };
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
