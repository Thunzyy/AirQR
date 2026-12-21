import { expect, test } from "@playwright/test";
import { pathToFileURL } from "node:url";

const portable = process.env.AIRQR_PORTABLE_HTML;
test.beforeEach(async ({ context, page }) => {
  if (portable) await context.setOffline(true);
  await page.goto(portable ? pathToFileURL(portable).href : "/");
});

test.describe("touch navigation", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("History returns from a note without leaving the tab or losing the note", async ({ page }) => {
    const nav = page.getByRole("navigation");
    const history = nav.getByRole("button", { name: "History" });
    const preview = page.getByRole("button", { name: "Preview file" });
    const viewer = page.getByTestId("history-note-viewer");
    await page.getByText("Note", { exact: true }).tap();
    await page.locator("textarea").fill("AirQR test navigation");
    await nav.getByRole("button", { name: "Encoder" }).tap();
    await expect(page.locator("textarea")).toHaveValue("AirQR test navigation");
    await page.getByRole("button", { name: "Generate QR GIF" }).tap();
    await expect(page.getByRole("button", { name: "Download GIF" })).toBeVisible();
    await history.tap();
    await preview.tap();
    await expect(viewer).toContainText("AirQR test navigation");
    const length = await page.evaluate(() => window.history.length);
    await history.tap();
    await expect(viewer).toBeHidden();
    await expect(preview).toBeVisible();
    await history.tap();
    await expect(history).toHaveAttribute("aria-current", "page");
    expect(await page.evaluate(() => window.history.length)).toBe(length);
    await preview.tap();
    await expect(viewer).toContainText("AirQR test navigation");
    await page.getByRole("button", { name: "Back", exact: true }).tap();
    await expect(preview).toBeVisible();
  });
});

test("Settings returns to its menu and switching to another tab still works", async ({ page }) => {
  const nav = page.getByRole("navigation");
  const settings = nav.getByRole("button", { name: "Settings" });
  const section = page.locator(".airqr-settings-menu").getByRole("button").first();
  const back = page.getByRole("button", { name: "Back to settings" });
  await settings.click();
  await section.click();
  await expect(back).toBeVisible();
  await settings.press("Enter");
  await expect(section).toBeVisible();
  await section.click();
  await nav.getByRole("button", { name: "Encoder" }).click();
  await expect(page.getByRole("button", { name: "Generate QR GIF" })).toBeVisible();
});
