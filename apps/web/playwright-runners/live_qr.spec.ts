import { expect, test } from "@playwright/test";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const portable = process.env.AIRQR_PORTABLE_HTML;
const entry = portable ? pathToFileURL(portable).href : "/";
test.beforeEach(async ({ context }) => {
  if (portable) await context.setOffline(true);
});

for (const width of [360, 1440]) {
  test(`Encoder stacks GIF above live QR at ${width}px and keeps color in Advanced`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(entry);
    const advanced = page.getByRole("button", { name: "Advanced Settings" });
    const color = page.getByRole("switch", { name: "QR color" });
    const gif = page.getByRole("button", { name: "Generate QR GIF", exact: true });
    const live = page.getByRole("button", { name: "Start live QR", exact: true });
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await expect(color).toBeHidden();
    await expect(gif).toBeDisabled();
    await expect(live).toBeDisabled();
    await expect(page.getByRole("button", { name: "Compare live QR and GIF" })).toHaveCount(0);
    const a = (await advanced.boundingBox())!;
    const g = (await gif.boundingBox())!;
    const l = (await live.boundingBox())!;
    expect(g.y).toBeGreaterThan(a.y + a.height);
    expect(l.y).toBeGreaterThan(g.y + g.height);
    expect(l.x).toBeCloseTo(g.x);
    expect(l.width).toBeCloseTo(g.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await advanced.click();
    await expect(color).toBeVisible();
    await color.click();
    await expect(page.getByLabel("QR palette")).toBeVisible();
    await advanced.click();
    await expect(color).toBeHidden();
    await expect(page.getByLabel("QR palette")).toBeHidden();
  });
}

// Both tabs run the application. Only the optical path is synthetic.
for (const layers of [1, 2, 3, 4, 0]) {
  test(layers ? "live transfer with " + (1 << layers) + " colors" : "missing stripe keeps the luminance QR", async ({ context, page, baseURL }) => {
    if (!portable) await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === new URL(baseURL!).origin || url.protocol === "blob:"
        ? route.continue() : route.abort();
    });
    const receiver = await context.newPage();
    await receiver.addInitScript((maskStripe) => {
      const sensor = document.createElement("canvas");
      sensor.width = sensor.height = 960;
      const ctx = sensor.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 960, 960);
      ctx.imageSmoothingEnabled = false;
      navigator.mediaDevices.getUserMedia = async () => sensor.captureStream(30);
      Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
        value: async () => [{ deviceId: "mock", kind: "videoinput", label: "Camera", groupId: "mock" }],
      });
      let index = 0;
      window.addEventListener("frame", (event) => {
        const image = new Image();
        image.onload = () => {
          // Force a mid-transfer reacquisition after the first stable frames.
          const left = index++ >= 2 ? 99 : 60;
          ctx.fillRect(0, 0, 960, 960);
          ctx.drawImage(image, left, 55, 820, 820 * image.height / image.width);
          if (maskStripe) ctx.fillRect(left, 55, 820, Math.ceil(820 * 4 / image.width));
        };
        // SAFETY: this test dispatches frame only with the canvas data URL as detail.
        image.src = (event as CustomEvent<string>).detail;
      });
    }, layers === 0);
    const input = randomBytes(16000);
    await Promise.all([page.goto(entry), receiver.goto(entry)]);
    await receiver.getByText("Scanner", { exact: true }).first().click();
    await page.locator("input[type=file]").first().setInputFiles({
      name: "live.bin", mimeType: "application/octet-stream", buffer: input,
    });
    await page.getByText("Advanced Settings", { exact: true }).click();
    const color = page.getByRole("switch", { name: "QR color" });
    await expect(color).not.toBeChecked();
    if (layers !== 1) {
      await color.click();
      await page.getByLabel("QR palette").selectOption(String(layers || 3));
    }
    await page.getByRole("button", { name: "Start live QR" }).click();
    const canvas = page.locator("dialog canvas");
    await expect(canvas).toBeVisible();
    await page.getByRole("button", { name: "Pause" }).click();
    const snapshot = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    const paused = await snapshot();
    await page.waitForTimeout(200);
    expect(await snapshot()).toBe(paused);
    await page.getByRole("button", { name: "Resume" }).click();
    await expect.poll(snapshot).not.toBe(paused);
    const download = receiver.getByRole("button", { name: "Download", exact: true });
    for (let i = 0; i < 50 && !await download.isVisible(); i++) {
      await receiver.evaluate(detail => window.dispatchEvent(new CustomEvent("frame", { detail })),
                              await snapshot());
      await receiver.waitForTimeout(110);
      if (i === 0) {
        await expect(receiver.getByText(new RegExp("Progress: .*[(]" + (layers || 1) + "/"))).toBeVisible();
      }
    }
    await expect(download).toBeVisible();
    const [file] = await Promise.all([receiver.waitForEvent("download"), download.click()]);
    expect(file.suggestedFilename()).toBe("live.bin");
    const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    expect(sha(await readFile(await file.path()))).toBe(sha(input));
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(canvas).toHaveCount(0);
  });
}

test("16 MiB keeps the GIF path and smaller files can exit live view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(entry);
  const input = page.locator("input[type=file]").first();
  const live = page.getByRole("button", { name: "Start live QR" });
  await input.setInputFiles({ name: "large.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(2 ** 24) });
  await expect(page.getByText("large.bin", { exact: true })).toBeVisible();
  await expect(live).toHaveCount(0);
  await page.getByText("Advanced Settings", { exact: true }).click();
  await expect(page.getByRole("switch", { name: "QR color" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate QR GIF" })).toBeEnabled();
  await input.setInputFiles({ name: "small.bin", mimeType: "application/octet-stream", buffer: randomBytes(64) });
  // The right edge used to open a separate help panel.
  await expect(live).toBeEnabled();
  const bounds = (await live.boundingBox())!;
  await live.click({ position: { x: bounds.width - 30, y: bounds.height / 2 } });
  await expect(page.locator("dialog canvas")).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog canvas")).toHaveCount(0);
  await expect(live).toBeEnabled();
});

test("Settings keeps the hover inside the menu and shares color with Advanced", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(entry);
  await page.getByText("Settings", { exact: true }).first().click();
  const menu = page.locator(".airqr-settings-menu");
  const rows = menu.getByRole("button");
  for (const row of [rows.first(), rows.last()]) {
    await row.hover();
    const inset = await row.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const menu = el.parentElement!.getBoundingClientRect();
      return Math.min(bounds.left - menu.left, menu.right - bounds.right,
        parseFloat(getComputedStyle(el).borderRadius));
    });
    expect(inset).toBeGreaterThan(0);
  }
  await rows.first().click();
  const color = page.getByRole("switch", { name: "QR color" });
  const palette = page.getByLabel("QR palette");
  await color.focus();
  await page.keyboard.press("Space");
  await palette.selectOption("2");
  await page.goto(entry);
  await expect(page.getByRole("button", { name: /Advanced Settings/ })).toHaveAttribute("aria-expanded", "false");
  await expect(color).toBeHidden();
  await page.getByText("Advanced Settings", { exact: true }).click();
  await expect(color).toBeVisible({ timeout: 3000 });
  await expect(color).toBeChecked();
  const live = page.getByRole("button", { name: "Start live QR", exact: true });
  await expect(live).toBeDisabled();
  await expect(palette).toHaveValue("2");
  await palette.selectOption("4");
  await page.locator("input[type=file]").first().setInputFiles({
    name: "color.bin", mimeType: "application/octet-stream", buffer: randomBytes(256),
  });
  await expect(live).toBeEnabled();
  await expect(page.getByRole("button", { name: "Generate QR GIF" })).toBeEnabled();
  await expect(color).toHaveCount(1);
  await expect(palette).toHaveValue("4");
  await page.getByText("Settings", { exact: true }).first().click();
  await rows.first().click();
  await expect(palette).toHaveValue("4");
  await expect(page.getByText("QR color", { exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("Advanced remembers the palette independently of the color switch", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const selectFile = async () => {
    await page.goto(entry);
    await page.locator("input[type=file]").first().setInputFiles({
      name: "palette.bin", mimeType: "application/octet-stream", buffer: randomBytes(256),
    });
    await page.getByText("Advanced Settings", { exact: true }).click();
  };
  await selectFile();
  const color = page.getByRole("switch", { name: "QR color" });
  const palette = page.getByLabel("QR palette");
  await expect(color).not.toBeChecked();
  await color.click();
  await expect(palette).toHaveValue("3");
  await palette.selectOption("4");
  await selectFile();
  await expect(color).toBeChecked();
  await expect(palette).toHaveValue("4");
  await color.click();
  await selectFile();
  await expect(palette).toHaveCount(0);
  await expect(color).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Start live QR", exact: true })).toBeVisible();
  await color.click();
  await expect(palette).toHaveValue("4");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("Advanced exposes a full v40-L symbol for a single live monochrome QR", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(entry);
  await page.locator("input[type=file]").first().setInputFiles({
    name: "dense.bin", mimeType: "application/octet-stream", buffer: randomBytes(65536),
  });
  await page.getByText("Advanced Settings", { exact: true }).click();
  const fps = page.getByRole("slider", { name: /Frame Rate/ });
  await fps.fill("30");
  const size = page.getByRole("slider", { name: /Packet Size/ });
  await size.press("End");
  await expect(size).toHaveAttribute("aria-valuetext", /2936/);
  const color = page.getByRole("switch", { name: "QR color" });
  await color.click();
  await expect(size).toHaveValue("2800");
  await color.click();
  await expect(size).toHaveAttribute("aria-valuetext", /2936/);
  await page.getByRole("button", { name: /Start live QR/ }).click();
  const qr = page.locator("dialog canvas");
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute("width", "213");
  await expect(qr).toHaveAttribute("height", "213");
  await page.getByRole("button", { name: "Pause" }).click();
  const snapshot = () => qr.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const paused = await snapshot();
  const stop = page.getByRole("button", { name: "Stop" });
  await page.setViewportSize({ width: 1104, height: 735 });
  await expect(qr).toHaveCSS("width", "639px");
  await expect(stop).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByText("dense.bin", { exact: true }).last()).toBeInViewport();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(stop).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => page.locator("dialog").evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.contains(
    document.querySelector("dialog canvas")))).toBe(true);
  await expect(qr).toBeInViewport({ ratio: 0.99 });
  await expect(stop).toBeInViewport({ ratio: 0.99 });
  expect(await snapshot()).toBe(paused);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect.poll(snapshot).not.toBe(paused);
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(qr).toBeVisible();
  await stop.click();
  await expect(qr).toHaveCount(0);
});
