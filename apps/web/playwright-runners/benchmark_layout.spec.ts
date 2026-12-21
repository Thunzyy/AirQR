import { expect, test } from "@playwright/test";
import { pathToFileURL } from "node:url";

const portable = process.env.AIRQR_PORTABLE_HTML;

for (const viewport of [{ width: 995, height: 383 }, { width: 390, height: 844 }]) {
  test(`benchmark actions scroll above the navigation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    if (portable) await page.context().setOffline(true);
    await page.goto(portable ? pathToFileURL(portable).href + "#/benchmark" : "/benchmark");
    const start = page.getByRole("button", { name: "Start Benchmark" });
    await expect(start).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#root #main-content").evaluate(el => {
      el.scrollTop = el.scrollHeight;
    });

    const navTop = await page.getByRole("navigation").evaluate(el => el.getBoundingClientRect().top);
    const bottom = await start.evaluate(el => el.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(navTop);
    await expect(start).toBeInViewport({ ratio: 1 });
  });
}
