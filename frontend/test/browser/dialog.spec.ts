import { expect, test } from "@playwright/test";

test("Dialog without an origin keeps its regular presentation and dismissal", async ({
    page,
}) => {
    await page.goto("http://127.0.0.1:3102/dialog-fixture");
    const trigger = page.getByRole("button", { name: "通常を開く" });
    const dialog = page.getByRole("dialog", { name: "通常のダイアログ" });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription("通常の説明");
    await expect(
        dialog.locator("xpath=ancestor::*[@data-morph-dialog]"),
    ).toHaveCount(0);
    await expect
        .poll(() => page.evaluate(() => document.body.style.overflow))
        .toBe("hidden");
    await page.keyboard.press("Shift+Enter");
    await expect(dialog).toHaveCount(0);
    await expect(
        page
            .getByRole("dialog", {
                name: "通常のダイアログ",
                includeHidden: true,
            })
            .locator(".."),
    ).toHaveAttribute("aria-hidden", "true");
    await expect
        .poll(() => page.evaluate(() => document.body.style.overflow))
        .not.toBe("hidden");
    await trigger.click();
    await dialog.getByRole("button", { name: "通常を閉じる" }).click();
    await expect(dialog).toHaveCount(0);
});

test("Dialog with an origin preserves Morph focus, Escape and action layout", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("http://127.0.0.1:3102/dialog-fixture");
    const trigger = page
        .getByRole("main")
        .getByRole("button", { name: "Morphを開く" });
    const allTriggers = page.getByRole("button", { name: "Morphを開く" });
    await expect(allTriggers).toHaveCount(1);
    const dialog = page.getByRole("dialog", { name: "Morphダイアログ" });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription("Morphの説明");
    await expect(
        dialog.locator("xpath=ancestor::*[@data-morph-dialog]"),
    ).toHaveCount(1);
    await expect(
        dialog.getByRole("button", { name: "Morphを閉じる" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "完了" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(allTriggers).toHaveCount(1);
    await expect
        .poll(() => page.evaluate(() => document.body.style.overflow))
        .not.toBe("hidden");
});
