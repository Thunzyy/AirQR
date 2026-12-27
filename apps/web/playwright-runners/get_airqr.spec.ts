import { expect, test } from "@playwright/test";

const landing = new URL("../../get-airqr/index.html", import.meta.url).href;

for (const width of [390, 1440]) {
  test(`AirQR downloads stay aligned across devices at ${width}px`, async ({ browser }) => {
    let baseline;
    for (const [userAgent, platform] of [["iPhone", "ios"], ["Android", "android"]]) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
        userAgent,
      });
      await page.goto(landing);
      await expect(page.locator(".is-recommended")).toHaveAttribute("data-platform", platform);
      await expect(page.locator(".platform-head h3")).toHaveText([
        "Android", "iPhone", "Windows", "Debian / Ubuntu", "macOS", "Offline Web",
      ]);

      const links = page.locator(".platform-actions .button-row");
      await expect(links).toHaveText([".apk", ".ipa", ".exe", ".zip", ".deb", ".zip", ".html"]);
      const boxes = await links.evaluateAll(elements => {
        const top = document.querySelector(".platform-list")!.getBoundingClientRect().top;
        return elements.map(el => {
          const rect = el.getBoundingClientRect();
          return { x: rect.x, y: rect.y - top, width: rect.width };
        });
      });
      for (const box of boxes) {
        expect(box.x).toBe(boxes[0].x);
        expect(box.width).toBe(boxes[0].width);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await page.close();
      baseline ??= boxes;
      expect(boxes).toEqual(baseline);
    }
  });
}
