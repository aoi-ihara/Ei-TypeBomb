import { expect, test } from "@playwright/test";

for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 700 },
]) {
    test(`online selection stays inside the panel at ${viewport.width}px`, async ({
        page,
    }) => {
        await page.setViewportSize(viewport);
        await page.goto("http://127.0.0.1:3102/online-selection-fixture");
        const panel = page.locator("[data-game-panel]");
        const choices = panel.getByRole("button", { name: /^[1-4]\. / });
        const group = panel.getByRole("group");
        const question = panel.locator("[data-question-slide-content]");

        for (const role of ["Own turn", "Other turn", "Spectator"]) {
            await page.getByRole("button", { name: role, exact: true }).click();
            await expect(choices).toHaveCount(4);
            for (const choice of await choices.all()) {
                await expect(choice.locator("..")).toHaveAttribute(
                    "data-variant",
                    "primary",
                );
                if (role === "Own turn") await expect(choice).toBeEnabled();
                else await expect(choice).toBeDisabled();
            }
            await expect
                .poll(async () => {
                    const bounds = await panel.boundingBox();
                    const answers = await group.boundingBox();
                    const content = await question.boundingBox();
                    if (!bounds || !answers || !content) return false;
                    return [answers, content].every(
                        (box) =>
                            box.x >= bounds.x - 1 &&
                            box.x + box.width <= bounds.x + bounds.width + 1 &&
                            box.y >= bounds.y - 1 &&
                            box.y + box.height <= bounds.y + bounds.height + 1,
                    );
                })
                .toBe(true);
        }

        await page
            .getByRole("button", { name: "Offline", exact: true })
            .click();
        for (const choice of await choices.all()) {
            await expect(choice.locator("..")).toHaveAttribute(
                "data-variant",
                "default",
            );
        }
    });
}
