// Run against a local production preview. Only the screen-to-camera hop is simulated.
// Example: node scripts/bench-live.mjs 20:1500:1 30:2000:3 60:2800:4
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const url = process.env.AIRQR_UI_BASE_URL || "https://127.0.0.1:5188/";
const length = Number(process.env.BENCH_BYTES || 262144);
if (!Number.isInteger(length) || length < 1 || length + 14 >= 2 ** 24) {
  throw Error("BENCH_BYTES must fit the normal AirQR payload");
}
const bytes = Buffer.alloc(length);
let state = 54;
for (let i = 0; i < bytes.length; i++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  bytes[i] = state & 255;
}
const digest = data => createHash("sha256").update(data).digest("hex");
const expected = digest(bytes);
const browser = await chromium.launch();

async function run(context, fps, size, layers) {
  const receive = await context.newPage();
  await receive.addInitScript(() => {
    const sensor = document.createElement("canvas");
    sensor.width = sensor.height = 1080;
    const ctx = sensor.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    navigator.mediaDevices.getUserMedia = async () => sensor.captureStream(60);
    Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
      value: async () => [{ deviceId: "mock", kind: "videoinput", label: "Camera", groupId: "mock" }],
    });
    let count = 0;
    let start;
    let end;
    window.bench = () => ({ count, seconds: (end - start) / 1000 });
    window.project = source => {
      const render = () => {
        const qr = source.document.querySelector("dialog canvas:not([hidden])");
        if (qr) {
          start ??= performance.now();
          const scale = Math.floor(1060 / qr.height);
          ctx.drawImage(qr, 10, 10, scale * qr.width, scale * qr.height);
          count++;
          if (document.body.innerText.includes("bench.bin")) {
            end = performance.now();
            return;
          }
        }
        requestAnimationFrame(render);
      };
      render();
    };
  });
  await receive.goto(url);
  await receive.getByText("Scanner", { exact: true }).first().click();
  const [send] = await Promise.all([
    receive.waitForEvent("popup"),
    receive.evaluate(() => { window.sender = window.open(location.origin + "/"); }),
  ]);
  send.setDefaultTimeout(6000);
  await send.locator("input[type=file]").first().setInputFiles({
    name: "bench.bin", mimeType: "application/octet-stream", buffer: bytes,
  });
  await send.getByText("Advanced Settings", { exact: true }).click();
  for (const [max, value] of [[60, fps], [2800, size]]) {
    await send.locator('input[type=range][max="' + max + '"]').first().evaluate((el, number) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(number));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  }
  const toggle = send.getByRole("switch", { name: "Live QR color" });
  if (layers > 1 && await toggle.count()) await toggle.click();
  if (layers > 1) await send.getByLabel("QR palette").selectOption(String(layers));
  await receive.evaluate(() => window.project(window.sender));
  await send.getByRole("button", { name: "Start live QR" }).click();
  await receive.waitForFunction(() => Number.isFinite(window.bench().seconds), null, { timeout: 35000 });
  const result = await receive.evaluate(() => window.bench());
  const [file] = await Promise.all([
    receive.waitForEvent("download"),
    receive.getByRole("button", { name: "Download", exact: true }).click(),
  ]);
  if (digest(await readFile(await file.path())) !== expected) throw Error("SHA-256 mismatch");
  return { ...result, bytes: bytes.length, kB_s: bytes.length / result.seconds / 1000, sha256: expected };
}

try {
  const profiles = process.argv.slice(2);
  if (!profiles.length) throw Error("Supply fps:packetSize:layers, for example 60:2800:4");
  for (const profile of profiles) {
    const [fps, size, layers] = profile.split(":").map(Number);
    if (profile.split(":").length !== 3 || !Number.isInteger(fps) || fps < 1 || fps > 60 ||
        size % 100 !== 0 || size < 100 || size > 2800 || ![1, 2, 3, 4].includes(layers)) {
      throw Error("Unsupported fps:packetSize:layers profile " + profile);
    }
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      console.log(JSON.stringify({ fps, size, layers, ...await run(context, fps, size, layers) }));
    } catch (error) {
      console.log(JSON.stringify({ fps, size, layers, error: String(error).slice(0, 300) }));
      process.exitCode = 1;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
