import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { GifReader, GifWriter } from "omggif";
import { unzipSync } from "fflate";

const portable = process.env.AIRQR_PORTABLE_HTML;
const entry = portable ? pathToFileURL(portable).href : "/";
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test.beforeEach(async ({ context }) => {
  if (portable) await context.setOffline(true);
});

async function download(page: Page, name: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name, exact: true }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

async function recover(page: Page, gif: Buffer, original: Buffer, zip = false) {
  await page.goto(entry);
  await page.getByText("Decoder", { exact: true }).first().click();
  await page.locator('input[accept=".gif,.zip"]').setInputFiles({
    name: zip ? "frames.zip" : "frames.gif", mimeType: zip ? "application/zip" : "image/gif", buffer: gif,
  });
  await page.getByRole("button", { name: "Decode GIF" }).click();
  const result = await download(page, "Save File");
  expect(result.name).toBe("roundtrip.bin");
  expect(sha(result.bytes)).toBe(sha(original));
}

test("the comparison opens inline and closes with Escape on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(entry);
  const help = page.getByRole("button", { name: "Compare live QR and GIF" });
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await help.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/fresh repair packets/)).toBeVisible();
  await expect(page.getByText(/fixed sequence/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.keyboard.press("Escape");
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await help.click();
  await expect(help).toHaveAttribute("aria-expanded", "true");
});

test("forced chunk export preserves the GIF palette and decodes from ZIP", async ({ page }) => {
  await page.goto(entry);
  const input = randomBytes(135000);
  await page.locator("input[type=file]").first().setInputFiles({
    name: "roundtrip.bin", mimeType: "application/octet-stream", buffer: input,
  });
  await page.getByText("Advanced Settings", { exact: true }).click();
  await page.getByRole("switch", { name: "QR color" }).click();
  await page.getByLabel("QR palette").selectOption("3");
  await page.getByRole("switch", { name: /Force Chunk Mode/ }).click();
  await page.getByRole("slider", { name: "Chunk Size" }).fill("0.1");
  await page.getByRole("button", { name: "Generate QR GIF" }).click();
  const { bytes } = await download(page, "Download ZIP");
  const files = Object.values(unzipSync(bytes));
  expect(files).toHaveLength(2);
  for (const gif of files) expect(new GifReader(gif).frameInfo(0).palette_size).toBe(8);
  await recover(page, bytes, input, true);
});

// Simulate a reader that only sees luminance and misses the reference strip.
function monochrome(reader: GifReader) {
  const side = reader.width;
  const rgba = new Uint8Array(side * reader.height * 4);
  const pixels = new Uint8Array(side * side);
  const out = Buffer.alloc(1024 + reader.numFrames() * (pixels.length * 2 + 64));
  const writer = new GifWriter(out, side, side, { palette: [0, 0xffffff] });
  for (let frame = 0; frame < reader.numFrames(); frame++) {
    reader.decodeAndBlitFrameRGBA(frame, rgba);
    for (let i = 0; i < pixels.length; i++) {
      const p = 4 * (i + 4 * side);
      pixels[i] = rgba[p] + rgba[p+1] + rgba[p+2] > 382 ? 1 : 0;
    }
    writer.addFrame(0, 0, side, side, Array.from(pixels));
  }
  return out.subarray(0, writer.end());
}

test("the optical scanner recovers a color GIF from only the first set of frames", async ({ page }) => {
  const input = randomBytes(16000);
  await page.goto(entry);
  await page.locator("input[type=file]").first().setInputFiles({
    name: "roundtrip.bin", mimeType: "application/octet-stream", buffer: input,
  });
  await page.getByText("Advanced Settings", { exact: true }).click();
  await page.getByRole("switch", { name: "QR color" }).click();
  await page.getByLabel("QR palette").selectOption("2");
  await page.getByRole("button", { name: "Generate QR GIF" }).click();
  const { bytes } = await download(page, "Download GIF");
  const gif = new GifReader(bytes);
  const count = Math.ceil(gif.numFrames() / 2);
  expect(count * 1500).toBeLessThan(input.length);
  await page.evaluate(({ width, height }) => {
    const sensor = document.createElement("canvas");
    sensor.width = sensor.height = 960;
    const ctx = sensor.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 960, 960);
    ctx.imageSmoothingEnabled = false;
    const frame = document.createElement("canvas");
    frame.width = width;
    frame.height = height;
    navigator.mediaDevices.getUserMedia = async () => sensor.captureStream(30);
    Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
      value: async () => [{ deviceId: "mock", kind: "videoinput", label: "Camera", groupId: "mock" }],
    });
    window.addEventListener("gif-frame", event => {
      // SAFETY: this test is the only sender of gif-frame and passes base64 RGBA pixels.
      const pixels = Uint8ClampedArray.from(atob((event as CustomEvent<string>).detail), c => c.charCodeAt(0));
      frame.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
      ctx.drawImage(frame, 60, 55, 820, 820 * height / width);
    });
  }, { width: gif.width, height: gif.height });
  await page.getByText("Scanner", { exact: true }).first().click();
  const save = page.getByRole("button", { name: "Download", exact: true });
  const rgba = Buffer.alloc(gif.width * gif.height * 4);
  for (let i = 0; i < 4 * count && !await save.isVisible(); i++) {
    gif.decodeAndBlitFrameRGBA(i % count, rgba);
    await page.evaluate(detail => window.dispatchEvent(new CustomEvent("gif-frame", { detail })), rgba.toString("base64"));
    await page.waitForTimeout(140);
  }
  await expect(save).toBeVisible();
  expect(sha((await download(page, "Download")).bytes)).toBe(sha(input));
});

for (const layers of [1, 2, 3, 4]) {
  test("GIF round trip with " + (1 << layers) + " colors", async ({ page }) => {
    await page.goto(entry);
    const input = randomBytes(16000);
    await page.locator("input[type=file]").first().setInputFiles({
      name: "roundtrip.bin", mimeType: "application/octet-stream", buffer: input,
    });
    if (layers > 1) {
      await page.getByText("Advanced Settings", { exact: true }).click();
      await page.getByRole("switch", { name: /QR color/i }).click();
      await page.getByLabel("QR palette").selectOption(String(layers));
      await page.getByText("Advanced Settings", { exact: true }).click();
    }
    await page.getByRole("button", { name: "Generate QR GIF" }).click();
    const { bytes } = await download(page, "Download GIF");
    const reader = new GifReader(bytes);
    expect(reader.frameInfo(0).palette_size).toBe(1 << layers);
    expect(reader.height).toBe(reader.width + (layers > 1 ? 4 : 0));
    if (layers === 1) {
      await recover(page, bytes, input);
      return;
    }
    // This prefix has too few frames to recover the file without the other planes.
    const count = Math.ceil(reader.numFrames() / layers);
    expect(count * 1500).toBeLessThan(input.length);
    const last = reader.frameInfo(count - 1);
    const prefix = Buffer.concat([bytes.subarray(0, last.data_offset + last.data_length), Buffer.from([0x3b])]);
    expect(new GifReader(prefix).numFrames()).toBe(count);
    await recover(page, prefix, input);
    await recover(page, monochrome(reader), input);
  });
}
