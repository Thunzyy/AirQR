// Run after npm run build. A fresh browser profile has never started the encoder.
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "vite";

test("the first GIF encodes and decodes offline, including after a reload", { timeout: 90000 }, async t => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.httpServer.listening && server.close());
  // AirQR deliberately disables service workers on loopback hostnames.
  // Trust only this preview's development certificate for service worker requests.
  const cert = new X509Certificate(server.config.preview.https.cert);
  const key = cert.publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(key).digest("base64");
  const browser = await chromium.launch({
    args: [
      "--host-resolver-rules=MAP airqr.test 127.0.0.1",
      "--ignore-certificate-errors-spki-list=" + pin,
    ],
  });
  t.after(() => browser.close());
  const url = "https://airqr.test:" + server.httpServer.address().port;
  const bytes = Buffer.alloc(16384);
  let seed = 42;
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }

  for (const { reload, offlineDecode } of [
    { reload: false, offlineDecode: false },
    { reload: true, offlineDecode: false },
    { reload: true, offlineDecode: true },
  ]) {
    const context = await browser.newContext({ locale: "en-US" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const failedAssets = [];
      page.on("requestfailed", request => {
        if (/\.(js|wasm|woff2?)$/.test(new URL(request.url()).pathname)) {
          failedAssets.push(request.url());
        }
      });
      if (offlineDecode) {
        // Another app cached the same root URL before AirQR was installed.
        await page.goto(url + "/favicon-32x32.png");
        await page.evaluate(async () => {
          const cache = await caches.open("other-app");
          await cache.put("/", new Response("Other app"));
        });
      }
      await page.goto(url);
      await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
      await context.setOffline(true);
      // Chromium can still issue service worker requests in offline mode.
      // Shut down the preview for the last, fully disconnected round trip.
      if (offlineDecode) await server.close();
      if (reload) await page.reload();
      if (offlineDecode) {
        assert.notEqual(await page.locator("body").innerText(), "Other app");
        assert.equal(await page.evaluate(async () =>
          (await caches.match("/", { cacheName: "other-app" }))?.text()), "Other app");
      }
      assert.equal(await page.evaluate(() => navigator.onLine), false);
      await page.locator('input[type="file"]').first().setInputFiles({
        name: "payload.bin", mimeType: "application/octet-stream", buffer: bytes,
      });
      const button = name => page.getByRole("button", { name, exact: true });
      if (offlineDecode) {
        // Missing glyphs render at different widths with different fallback fonts.
        const widths = await page.evaluate(async () => {
          const label = "Unavailable · Connecté · 0123456789";
          await document.fonts.load("600 12px Manrope", label);
          const ctx = document.createElement("canvas").getContext("2d");
          return ["monospace", "serif"].map(fallback => {
            ctx.font = "600 12px Manrope, " + fallback;
            return ctx.measureText(label).width;
          });
        });
        assert.equal(widths[0], widths[1], "Manrope must cover the entire label offline");
      }
      await button("Generate QR GIF").click();
      await button("Download GIF").waitFor();
      const [gif] = await Promise.all([page.waitForEvent("download"), button("Download GIF").click()]);
      assert.deepEqual(failedAssets, []);

      if (!offlineDecode) await context.setOffline(false);
      await page.getByText("Decoder", { exact: true }).first().click();
      await page.locator('input[accept=".gif,.zip"]').setInputFiles({
        name: "transfer.gif", mimeType: "image/gif", buffer: await readFile(await gif.path()),
      });
      await button("Decode GIF").click();
      const [decoded] = await Promise.all([page.waitForEvent("download"), button("Save File").click()]);
      assert.deepEqual(await readFile(await decoded.path()), bytes);
      if (offlineDecode) assert.deepEqual(failedAssets, []);
    } finally {
      await context.close();
    }
  }
});
