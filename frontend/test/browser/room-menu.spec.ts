import { expect, test } from "@playwright/test";

test("offline play fills its room grid column before and after opening the menu", async ({
    page,
}) => {
    await page.addInitScript(() => {
        // Morph emits this synchronously after its first measurement, before a
        // ResizeObserver can correct an undersized trigger.
        const sample = () => {
            const offline = document.querySelector(
                'main button[aria-haspopup="menu"][aria-expanded="false"]',
            );
            const online = Array.from(
                document.querySelectorAll("main button"),
            ).find((button) => button.textContent === "オンライン");
            if (
                !offline ||
                !online ||
                getComputedStyle(offline).visibility !== "visible"
            ) {
                return;
            }
            window.removeEventListener("morphcursorchange", sample);
            const { width, height } = offline.getBoundingClientRect();
            const reference = online.getBoundingClientRect();
            document.documentElement.dataset.roomTriggerInitialSize =
                JSON.stringify({
                    width: Math.round(width),
                    height: Math.round(height),
                    onlineWidth: Math.round(reference.width),
                    onlineHeight: Math.round(reference.height),
                });
        };
        window.addEventListener("morphcursorchange", sample);
    });
    await page.route("**/api/room-list-viewer", (route) =>
        route.fulfill({
            json: { currentUser: null, ownedRoomIds: [], savedRoomIds: [] },
        }),
    );
    await page.goto("http://127.0.0.1:3102/menu-trigger-fixture");

    const online = page.getByRole("main").getByRole("button", {
        name: "オンライン",
        exact: true,
    });
    const offline = page.getByRole("button", {
        name: "オフライン",
        exact: true,
    });
    const expectEqualSize = async () => {
        const reference = (await online.boundingBox())!;
        await expect
            .poll(async () => {
                const trigger = (await offline.boundingBox())!;
                return {
                    width: Math.round(trigger.width),
                    height: Math.round(trigger.height),
                };
            })
            .toEqual({
                width: Math.round(reference.width),
                height: Math.round(reference.height),
            });
    };

    await expect(offline).toHaveAttribute("aria-expanded", "false");
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-room-trigger-initial-size", /./);
    const { width, height, onlineWidth, onlineHeight } = JSON.parse(
        (await root.getAttribute("data-room-trigger-initial-size"))!,
    );
    expect({ width, height }).toEqual({
        width: onlineWidth,
        height: onlineHeight,
    });
    await expectEqualSize();
    await offline.click();
    await expect(
        page.getByRole("menuitem", { name: "タイピング" }),
    ).toBeFocused();
    await page.keyboard.press("End");
    await expect(
        page.getByRole("menuitem", { name: "カード", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Home");
    await expect(
        page.getByRole("menuitem", { name: "タイピング" }),
    ).toBeFocused();
    // This fixture disables selection practice; only input and card are available.
    await expect(
        page.getByRole("menuitem", { name: "選択", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(
        page.getByRole("menuitem", { name: "カード", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(
        page.getByRole("menuitem", { name: "タイピング" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Enter");
    await expect(offline).toBeFocused();
    await expectEqualSize();
    const roomUrl = page.url();
    await offline.click();
    await expect(
        page.getByRole("menuitem", { name: "タイピング" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(offline).toBeFocused();
    await expect(page).toHaveURL(roomUrl);
    await page.setViewportSize({ width: 390, height: 760 });
    await expectEqualSize();
});
