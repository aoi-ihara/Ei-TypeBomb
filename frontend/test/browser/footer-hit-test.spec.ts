import { expect, test } from "@playwright/test";

for (const viewport of [
    { width: 1280, height: 800 },
    { width: 430, height: 800 },
]) {
    test(`footer passes through non-link clicks at ${viewport.width}px`, async ({
        page,
    }) => {
        await page.setViewportSize(viewport);
        await page.goto("http://127.0.0.1:3102/footer-hit-test");

        const footer = page.locator("[data-navigation-footer]");
        const terms = footer.getByRole("link", { name: "利用規約" });
        const copyright = footer.getByText("© 2026", { exact: false });
        const clicks = page.getByTestId("behind-clicks");

        await expect(footer).toBeVisible();
        await expect(clicks).toHaveText("0");
        const footerBox = await footer.boundingBox();
        const copyrightBox = await copyright.boundingBox();
        const termsBox = await terms.boundingBox();
        if (!footerBox || !copyrightBox || !termsBox) {
            throw new Error("Footer geometry is unavailable");
        }

        // The transparent side of the full-width footer must not steal clicks.
        const leftSpace = copyrightBox.x - footerBox.x;
        const rightSpace =
            footerBox.x + footerBox.width - termsBox.x - termsBox.width;
        const x =
            rightSpace >= leftSpace
                ? termsBox.x + termsBox.width + rightSpace / 2
                : footerBox.x + leftSpace / 2;
        await page.mouse.click(x, footerBox.y + footerBox.height / 2);
        await expect(clicks).toHaveText("1");

        // The noninteractive copyright text also lets clicks through.
        await page.mouse.click(
            copyrightBox.x + copyrightBox.width / 2,
            copyrightBox.y + copyrightBox.height / 2,
        );
        await expect(clicks).toHaveText("2");

        // A normal Playwright click must still be actionable on the link.
        await expect(terms).toHaveAttribute("href", "/docs/law/terms-of-use");
        await terms.click({ trial: true });
        await expect(clicks).toHaveText("2");
    });
}
