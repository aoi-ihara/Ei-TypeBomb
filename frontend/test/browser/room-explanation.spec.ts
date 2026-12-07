import { expect, test } from "@playwright/test";

for (const javaScriptEnabled of [true, false]) {
    test.describe(`room explanation (JavaScript: ${javaScriptEnabled})`, () => {
        test.use({ javaScriptEnabled });

        test("starts collapsed and toggles the complete multiline explanation", async ({
            page,
        }) => {
            await page.goto("http://127.0.0.1:3102/explanation");
            const disclosure = page.locator("[data-room-explanation] details");
            const summary = disclosure.locator("summary");
            const preview = page.locator("[data-room-explanation-preview]");
            const full = page.locator("[data-room-explanation-full]");

            async function expectCollapsed() {
                await expect(disclosure).not.toHaveAttribute("open", "");
                await expect(summary).toHaveText("もっと見る閉じる");
                await expect(summary.getByText("もっと見る")).toBeVisible();
                await expect(summary.getByText("閉じる")).toBeHidden();
                await expect(preview).toBeVisible();
                await expect(preview).toHaveCSS("white-space", "normal");
                await expect(preview).toHaveCSS("-webkit-line-clamp", "3");
                await expect(full).toBeHidden();
            }

            await expectCollapsed();
            const collapsedHeight = (await preview.boundingBox())!.height;

            await summary.click();
            await expect(disclosure).toHaveAttribute("open", "");
            await expect(summary.getByText("閉じる")).toBeVisible();
            await expect(summary.getByText("もっと見る")).toBeHidden();
            await expect(preview).toBeHidden();
            await expect(full).toBeVisible();
            await expect(full).toHaveCSS("white-space", "pre-wrap");
            expect((await full.boundingBox())!.height).toBeGreaterThan(
                collapsedHeight,
            );
            expect((await full.boundingBox())!.y + (await full.boundingBox())!.height)
                .toBeLessThanOrEqual((await summary.boundingBox())!.y);

            await summary.click();
            await expectCollapsed();
            await summary.focus();
            await page.keyboard.press("Enter");
            await expect(disclosure).toHaveAttribute("open", "");
            await page.reload();
            await expectCollapsed();
        });
    });
}
