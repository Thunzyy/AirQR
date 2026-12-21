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
    expect(g.width).toBeCloseTo(Math.min(width, 850) - 2 * 16);
    expect(g.x + g.width / 2).toBeCloseTo(width / 2);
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
          // The displayed canvas includes the stripe above the square QR.
          if (maskStripe) ctx.fillRect(left, 55, 820, Math.ceil(820 * (image.height - image.width) / image.width));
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
    const canvas = page.getByTestId("qr-gif-viewer").locator("canvas");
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
    await receiver.getByRole("navigation").getByRole("button", { name: "Scanner" }).click();
    await expect(download).toBeHidden();
    await expect(receiver.locator("video")).toBeAttached();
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
  await expect(page.getByTestId("qr-gif-viewer").locator("canvas")).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("qr-gif-viewer").locator("canvas")).toHaveCount(0);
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
  await expect(color).toHaveAccessibleName("QR color Beta");
  await color.focus();
  await page.keyboard.press("Space");
  await palette.selectOption("2");
  await page.goto(entry);
  await expect(page.getByRole("button", { name: /Advanced Settings/ })).toHaveAttribute("aria-expanded", "false");
  await expect(color).toBeHidden();
  await page.getByText("Advanced Settings", { exact: true }).click();
  await expect(color).toBeVisible({ timeout: 3000 });
  await expect(color).toHaveAccessibleName("QR color Beta");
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

test("live uses the GIF result, can replay recent frames and hands back to GIF export", async ({ page }) => {
  await page.goto(entry);
  await page.locator("input[type=file]").first().setInputFiles({
    name: "test.bin", mimeType: "application/octet-stream", buffer: randomBytes(16000),
  });
  await page.getByRole("button", { name: "Start live QR" }).click();
  const viewer = page.getByTestId("qr-gif-viewer");
  const qr = viewer.locator("canvas");
  const slider = viewer.getByLabel("Frame scrubber");
  const frame = viewer.getByLabel("Frame number");
  const fps = viewer.getByLabel("Playback FPS", { exact: true });
  await expect(qr).toBeVisible();
  await expect(viewer.getByTestId("qr-min-scan-badge")).toContainText("1.1s");
  await fps.fill("60");
  await expect.poll(async () => Number(await slider.getAttribute("min")), { timeout: 12000 }).toBeGreaterThan(0);
  await viewer.getByRole("button", { name: "Pause" }).click();
  const latest = Number(await frame.inputValue());
  expect(Number(await slider.getAttribute("min"))).toBe(latest - 128);
  const snapshot = () => qr.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const recent = await snapshot();
  await viewer.getByLabel("Previous frame").click();
  await expect(frame).toHaveValue(String(latest - 1));
  await expect.poll(snapshot).not.toBe(recent);
  await viewer.getByLabel("Next frame").click();
  await expect.poll(snapshot).toBe(recent);
  await slider.fill(String(latest - 128));
  await expect(frame).toHaveValue(String(latest - 127));
  await frame.fill(String(latest - 1));
  await frame.press("Enter");
  await expect(slider).toHaveValue(String(latest - 2));
  await slider.fill(String(latest - 1));
  await expect.poll(snapshot).toBe(recent);
  await viewer.getByLabel("Next frame").click();
  await expect(frame).toHaveValue(String(latest + 1));
  await expect.poll(snapshot).not.toBe(recent);
  const original = (await qr.boundingBox())!.width;
  await viewer.getByLabel("Zoom In").click();
  await expect.poll(async () => (await qr.boundingBox())!.width).toBeGreaterThan(original);
  await viewer.getByLabel("Reset zoom").click();
  await expect.poll(async () => (await qr.boundingBox())!.width).toBe(original);
  await page.getByRole("button", { name: "Generate QR GIF" }).click();
  await expect(page.getByRole("button", { name: "Download GIF" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(viewer).toHaveCount(1);
});

test.describe("live display", () => {
  test.use({ deviceScaleFactor: 1.25, viewport: { width: 1097, height: 692 } });

  test("sharp device pixels, one playback toggle and adjustable FPS without restarting", async ({ page }) => {
    await page.goto(entry);
    await page.locator("input[type=file]").first().setInputFiles({
      name: "live.bin", mimeType: "application/octet-stream", buffer: randomBytes(65536),
    });
    // Exercise the viewport fallback used on browsers without native fullscreen.
    await page.evaluate(() => Object.defineProperty(document, "fullscreenEnabled", { value: false }));
    await page.getByRole("button", { name: "Start live QR" }).click();
    const viewer = page.getByTestId("qr-gif-viewer");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("gif-preview-result-header")).toContainText("live.bin");
    await expect(page.getByRole("button", { name: /Download/ })).toHaveCount(0);
    const qr = viewer.locator("canvas");
    await expect(qr).toBeVisible();
    const toggle = viewer.getByRole("button", { name: /^(Pause|Resume)$/ });
    await expect(toggle).toHaveCount(1);
    await expect(toggle.locator('[data-icon="pause"]')).toBeVisible();
    await toggle.click();
    await expect(toggle.locator('[data-icon="play_arrow"]')).toBeVisible();
    const workers = page.workers();
    const snapshot = () => qr.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    const paused = await snapshot();
    const fps = viewer.getByRole("spinbutton", { name: "Playback FPS" });
    await expect(fps).toHaveValue("10");
    await viewer.getByRole("button", { name: "Playback FPS +" }).click();
    await expect(fps).toHaveValue("11");
    await viewer.getByRole("button", { name: "Playback FPS -" }).click();
    await expect(fps).toHaveValue("10");
    await fps.fill("90");
    await expect(fps).toHaveValue("60");
    await fps.fill("1");
    await fps.press("Enter");
    expect(await snapshot()).toBe(paused);
    const sharp = () => qr.evaluate((c: HTMLCanvasElement) => {
      const bounds = c.getBoundingClientRect();
      if (c.width !== Math.round(bounds.width * devicePixelRatio) ||
          c.height !== Math.round(bounds.height * devicePixelRatio)) return false;
      const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let black = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 0) black++;
        else if (data[i] !== 255) return false;
      }
      return black > data.length / 16 && black < data.length / 5;
    });
    await expect.poll(sharp).toBe(true);
    await viewer.getByRole("button", { name: "Fullscreen", exact: true }).click();
    await expect(viewer.locator('[data-icon="fullscreen_exit"]')).toBeVisible();
    await expect.poll(sharp).toBe(true);
    await page.keyboard.press("Escape");
    await expect(viewer.locator('[data-icon="fullscreen"]')).toBeVisible();
    await expect.poll(sharp).toBe(true);
    await expect.poll(snapshot).toBe(paused);
    await toggle.click();
    await expect.poll(snapshot).not.toBe(paused);
    const slow = await snapshot();
    await page.waitForTimeout(200);
    expect(await snapshot()).toBe(slow);
    await fps.fill("25");
    await expect.poll(snapshot, { timeout: 800, intervals: [50] }).not.toBe(slow);
    expect(page.workers()).toEqual(workers);
    await page.getByRole("button", { name: "Stop" }).click();
    await page.getByText("Advanced Settings", { exact: true }).click();
    await expect(page.getByRole("slider", { name: /Frame Rate/ })).toHaveValue("10");
  });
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
  const qr = page.getByTestId("qr-gif-viewer").locator("canvas");
  await expect(qr).toBeVisible();
  await expect(qr).toHaveCSS("aspect-ratio", "213 / 213");
  await page.getByRole("button", { name: "Pause" }).click();
  // Compare modules, not the differently sized display buffers.
  const snapshot = () => qr.evaluate((el: HTMLCanvasElement) => {
    const symbol = document.createElement("canvas");
    symbol.width = symbol.height = 213;
    const context = symbol.getContext("2d")!;
    context.imageSmoothingEnabled = false;
    context.drawImage(el, 0, 0, 213, 213);
    return symbol.toDataURL();
  });
  const paused = await snapshot();
  const stop = page.getByRole("button", { name: "Stop" });
  await page.setViewportSize({ width: 1104, height: 735 });
  const surface = page.getByTestId("qr-viewer-surface");
  await surface.scrollIntoViewIfNeeded();
  await expect(qr).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId("gif-preview-result-header")).toContainText("dense.bin");
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await page.getByRole("button", { name: "Collapse controls" }).click();
  await expect(qr).toHaveCSS("width", "639px");
  await page.getByRole("button", { name: "Show controls" }).click();
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await surface.evaluate(el => el.scrollIntoView({ block: "center" }));
  await expect(qr).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => surface.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  const rate = surface.getByRole("spinbutton", { name: "Playback FPS" });
  await expect.poll(async () => (await rate.boundingBox())!.width).toBeGreaterThan(24);
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.contains(
    document.querySelector("[data-live] canvas")))).toBe(true);
  await expect(qr).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId("qr-controls-panel")).toBeInViewport({ ratio: 0.99 });
  await expect.poll(snapshot).toBe(paused);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect.poll(snapshot).not.toBe(paused);
  await expect.poll(async () => (await rate.boundingBox())!.width).toBeGreaterThan(24);
  await rate.fill("20");
  await expect(qr).toHaveCSS("aspect-ratio", "185 / 185");
  await rate.fill("30");
  await expect(qr).toHaveCSS("aspect-ratio", "213 / 213");
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(qr).toBeVisible();
  await stop.click();
  await expect(qr).toHaveCount(0);
});
