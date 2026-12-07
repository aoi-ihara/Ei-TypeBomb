import { expect, test } from "@playwright/test";

test("room explanation starts collapsed and toggles the complete multiline text", async ({
    page,
}) => {
    await page.goto("http://127.0.0.1:3102/explanation");
    const explanation = page.locator("[data-room-explanation]");
    const toggle = page.getByRole("button", {
        name: /^(もっと見る|閉じる)$/,
    });
    const original = Array.from(
        { length: 12 },
        (_, index) => `説明文の${index + 1}行目です。`,
    ).join("\n");

    async function expectCollapsed() {
        await expect(toggle).toHaveAccessibleName("もっと見る");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(explanation).toHaveCSS("white-space", "normal");
        await expect(explanation).toHaveCSS("-webkit-line-clamp", "3");
        expect(await explanation.textContent()).toBe(
            original.replace(/\n/g, " "),
        );
    }

    async function expectExpanded() {
        await expect(toggle).toHaveAccessibleName("閉じる");
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(explanation).toHaveCSS("white-space", "pre-wrap");
        await expect(explanation).toHaveCSS("-webkit-line-clamp", "none");
        await expect(explanation).toHaveCSS("overflow", "visible");
        expect(await explanation.textContent()).toBe(original);
    }

    await expectCollapsed();
    const collapsedHeight = (await explanation.boundingBox())!.height;
    expect(await toggle.getAttribute("aria-controls")).toBe(
        await explanation.getAttribute("id"),
    );

    await toggle.click();
    await expectExpanded();
    expect((await explanation.boundingBox())!.height).toBeGreaterThan(
        collapsedHeight,
    );

    await toggle.click();
    await expectCollapsed();
    expect((await explanation.boundingBox())!.height).toBe(collapsedHeight);

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expectExpanded();
    await page.keyboard.press("Space");
    await expectCollapsed();

    await toggle.click();
    await expectExpanded();
    await page.reload();
    await expectCollapsed();
});
