import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { GifReader, GifWriter } from "omggif";
import { unzipSync } from "fflate";
import { livePalette, STRIPE_HEIGHT } from "../src/workers/livePalette";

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

// Model a lower-resolution color channel offset toward the right. Keep
// luminance intact so the scanner can still locate the base QR.
function mixNeighborChroma(rgba: Buffer, width: number, height: number, symmetric = false) {
  const source = new Uint8ClampedArray(rgba);
  const stride = width * 4;
  const light = (i: number) => 0.299 * source[i] + 0.587 * source[i + 1] + 0.114 * source[i + 2];
  for (let y = STRIPE_HEIGHT + 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * stride + x * 4;
      const mix = (j: number) => symmetric
        ? 0.44 * source[j] + 0.14 * (source[j + 4] + source[j - 4] + source[j - stride] + source[j + stride])
        : 0.45 * source[j] + 0.24 * source[j + 4] + 0.07 * source[j - 4]
        + 0.12 * (source[j - stride] + source[j + stride]);
      const offset = light(i) - (0.299 * mix(i) + 0.587 * mix(i + 1) + 0.114 * mix(i + 2));
      for (let j = i; j < i + 3; j++) rgba[j] = Math.round(Math.max(0, Math.min(255, mix(j) + offset)));
    }
  }
}

async function scanFirstGroup(page: Page, layers: 2 | 3 | 4, profile: "normal" | "vivid" | "bleed" | "muted" | "dim" | "mixed" | "offset" | "moving" = "normal") {
  const input = randomBytes(layers === 4 ? 176000 : layers === 3 ? 45000 : 16000);
  await page.goto(entry);
  await page.locator("input[type=file]").first().setInputFiles({
    name: "roundtrip.bin", mimeType: "application/octet-stream", buffer: input,
  });
  await page.getByText("Advanced Settings", { exact: true }).click();
  await page.getByRole("switch", { name: "QR color" }).click();
  await page.getByLabel("QR palette").selectOption(String(layers));
  await page.getByRole("button", { name: "Generate QR GIF" }).click();
  const { bytes } = await download(page, "Download GIF");
  const palette = livePalette(layers);
  const canvas = page.getByTestId("qr-gif-viewer").locator("canvas").first();
  await expect.poll(() => canvas.evaluate((element, { count, y }) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("Missing GIF canvas");
    const ctx = element.getContext("2d")!;
    return Array.from({ length: count }, (_, i) => {
      const x = Math.floor(element.width * (i + 0.5) / count);
      return Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
    });
  }, { count: palette.length, y: STRIPE_HEIGHT / 2 })).toEqual(palette);
  const gif = new GifReader(bytes);
  if (profile === "moving") {
    // A green cast in the shadows, with a much more neutral white point.
    bytes.set([
      32, 61, 34, 225, 90, 228, 32, 53, 209, 87, 222, 224,
      194, 45, 56, 187, 169, 73, 43, 89, 45, 227, 225, 217,
    ], gif.frameInfo(0).palette_offset);
  }
  if (profile === "muted") {
    // Measured swatches from a phone viewing the synthetic 8-color strip.
    // Only the simulated camera sees these colors.
    const measured = [
      [71, 70, 79], [219, 101, 222], [49, 75, 199], [100, 233, 224],
      [175, 72, 76], [193, 185, 85], [88, 111, 87], [227, 223, 201],
    ];
    bytes.set(measured.flat(), gif.frameInfo(0).palette_offset);
  }
  if (layers === 3 && (profile === "mixed" || profile === "offset")) {
    // Measured strip colors, with the smaller data cells affected by chroma bleed.
    bytes.set([
      45, 48, 54, 225, 110, 220, 5, 62, 220, 93, 244, 229,
      198, 46, 43, 204, 210, 61, 73, 147, 64, 230, 230, 205,
    ], gif.frameInfo(0).palette_offset);
  }
  if (profile === "dim") {
    const { palette_offset, palette_size } = gif.frameInfo(0);
    for (let i = palette_offset; i < palette_offset + 3 * palette_size; i++) {
      bytes[i] = Math.round(bytes[i] * 0.36);
    }
  }
  const count = Math.ceil(gif.numFrames() / layers);
  // Even an entire missing plane must prevent recovery from this prefix.
  expect(count * (layers - 1) * 1500).toBeLessThan(input.length);
  await page.evaluate(({ width, height, layers, mixed, offset, moving }) => {
    const sensor = document.createElement("canvas");
    sensor.width = layers === 3 || offset ? 720 : 960;
    sensor.height = layers === 3 || offset ? 1280 : 960;
    const ctx = sensor.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, sensor.width, sensor.height);
    ctx.imageSmoothingEnabled = false;
    const frame = document.createElement("canvas");
    frame.width = width;
    frame.height = height;
    const display = document.createElement("canvas");
    display.width = width * 4;
    display.height = height * 4;
    const screen = display.getContext("2d")!;
    screen.imageSmoothingEnabled = false;
    navigator.mediaDevices.getUserMedia = async () => sensor.captureStream(30);
    Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
      value: async () => [{ deviceId: "mock", kind: "videoinput", label: "Camera", groupId: "mock" }],
    });
    let exposure = 0;
    window.addEventListener("gif-frame", event => {
      // SAFETY: this test is the only sender of gif-frame and passes base64 RGBA pixels.
      const pixels = Uint8ClampedArray.from(atob((event as CustomEvent<string>).detail), c => c.charCodeAt(0));
      frame.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
      if (moving) {
        // Move beyond the previous crop and change distance and tilt.
        const phase = exposure++ / 4;
        const side = width * (4 + 0.3 * Math.cos(phase));
        ctx.fillRect(0, 0, sensor.width, sensor.height);
        ctx.save();
        ctx.translate(360 + 12 * Math.sin(phase), Math.floor(phase) % 2 ? 880 : 400);
        ctx.rotate(0.08 * Math.sin(phase));
        ctx.drawImage(frame, -side / 2, -side * height / width / 2, side, side * height / width);
        ctx.restore();
        return;
      }
      if (layers === 3 || offset) {
        // Optical blur before video chroma subsampling. The strip stays sharp
        // enough to calibrate, but individual cells are under four pixels wide.
        ctx.filter = "blur(0.8px)";
        if (offset) {
          // A dense QR below four sensor pixels per cell. Displace only the
          // subsampled color by one pixel, retaining full-resolution luma.
          const side = Math.round(width * (layers === 4 ? 3.6 : 3.5));
          const x = Math.floor((sensor.width - side) / 2), y = Math.floor((sensor.height - side) / 2);
          screen.drawImage(frame, 0, 0, display.width, display.height);
          ctx.imageSmoothingEnabled = true;
          ctx.filter = "none";
          ctx.drawImage(display, x, y, side, Math.round(side * height / width));
          ctx.filter = "blur(0.8px)";
          ctx.drawImage(display, x, y, side, Math.round(side * height / width));
          ctx.filter = "none";
          const source = ctx.getImageData(0, 0, sensor.width, sensor.height);
          const low = document.createElement("canvas");
          const subsampling = layers === 4 ? 2.6 : 2.4;
          low.width = Math.round(sensor.width / subsampling);
          low.height = Math.round(sensor.height / subsampling);
          const lowCtx = low.getContext("2d")!;
          lowCtx.imageSmoothingQuality = "high";
          lowCtx.drawImage(sensor, 0, 0, low.width, low.height);
          ctx.drawImage(low, 1, 0, sensor.width, sensor.height);
          const rgb = source.data, color = ctx.getImageData(0, 0, sensor.width, sensor.height).data;
          for (let i = 0; i < rgb.length; i += 4) {
            const delta = (77 * (rgb[i] - color[i]) + 150 * (rgb[i + 1] - color[i + 1])
              + 29 * (rgb[i + 2] - color[i + 2])) / 256;
            for (let k = 0; k < 3; k++) rgb[i + k] = color[i + k] + delta;
          }
          ctx.putImageData(source, 0, 0);
        } else if (mixed) {
          screen.drawImage(frame, 0, 0, display.width, display.height);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(display, 55, 360, 610, Math.round(610 * height / width));
        } else {
          ctx.drawImage(frame, 97.5, 360, 525, Math.round(525 * height / width));
        }
      } else {
        ctx.drawImage(frame, 60, 55, 820, 820 * height / width);
      }
    });
  }, { width: gif.width, height: gif.height, layers, mixed: profile === "mixed", offset: profile === "offset", moving: profile === "moving" });
  await page.getByText("Scanner", { exact: true }).first().click();
  const save = page.getByRole("button", { name: "Download", exact: true });
  const rgba = Buffer.alloc(gif.width * gif.height * 4);
  for (let i = 0; i < 4 * count && !await save.isVisible(); i++) {
    gif.decodeAndBlitFrameRGBA(i % count, rgba);
    if (profile === "bleed" || profile === "mixed") mixNeighborChroma(rgba, gif.width, gif.height, profile === "mixed");
    if (profile === "vivid") {
      // Simulate reduced neutral contrast and enhanced saturation in the camera.
      // Apply the same transform to the strip and the encoded data.
      for (let j = 0; j < rgba.length; j += 4) {
        const neutral = rgba[j] === rgba[j + 1] && rgba[j] === rgba[j + 2];
        for (let k = j; k < j + 3; k++) {
          const value = (rgba[k] - 128) * (neutral ? 0.58 : 1.25) + 128;
          rgba[k] = Math.max(0, Math.min(255, Math.round(value)));
        }
      }
    }
    await page.evaluate(detail => window.dispatchEvent(new CustomEvent("gif-frame", { detail })), rgba.toString("base64"));
    await page.waitForTimeout(layers === 3 ? 100 : 140);
  }
  await expect(save).toBeVisible();
  expect(sha((await download(page, "Download")).bytes)).toBe(sha(input));
}

test("the optical scanner restarts after the first decoder script fails to load", async ({ page }) => {
  test.skip(Boolean(portable), "The portable build embeds the worker.");
  let loads = 0;
  await page.route(/\/scan\.worker[^/]*\.(js|ts)(\?|$)/, route => {
    loads++;
    return loads === 1 ? route.abort() : route.continue();
  });
  await scanFirstGroup(page, 3);
  expect(loads).toBeGreaterThanOrEqual(2);
});

test("the optical scanner recovers a color GIF from only the first set of frames", async ({ page }) => {
  await scanFirstGroup(page, 2);
});

test("the optical scanner recovers all four layers of a 16-color GIF", async ({ page }) => {
  await scanFirstGroup(page, 4);
});

test("the optical scanner restores 16 colors with blurred chroma at 3.6 pixels per module", async ({ page }) => {
  await scanFirstGroup(page, 4, "offset");
});

test("the optical scanner recovers all three layers of a blurred 8-color GIF at 720p", async ({ page }) => {
  await scanFirstGroup(page, 3);
});

test("the optical scanner calibrates saturated colors beyond the neutral range", async ({ page }) => {
  await scanFirstGroup(page, 3, "vivid");
});

test("the optical scanner finds dim eight-color codes and recovers the file", async ({ page }) => {
  await scanFirstGroup(page, 3, "dim");
});

test("the optical scanner recovers three layers when green approaches black", async ({ page }) => {
  await scanFirstGroup(page, 3, "muted");
});

test("the optical scanner recovers three layers as framing changes under a green cast", async ({ page }) => {
  await scanFirstGroup(page, 3, "moving");
});

test("the optical scanner recovers a matched palette with color mixing on all four sides", async ({ page }) => {
  await scanFirstGroup(page, 3, "mixed");
});

test("the optical scanner aligns displaced chroma at 3.5 pixels per module", async ({ page }) => {
  await scanFirstGroup(page, 3, "offset");
});

test("the optical scanner recovers all three layers with directional color bleed", async ({ page }) => {
  await scanFirstGroup(page, 3, "bleed");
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
