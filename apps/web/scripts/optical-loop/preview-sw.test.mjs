import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "@playwright/test";

test("the optical preview replaces a stale worker without reloading the camera page", { timeout: 15000 }, async t => {
  const preview = await readFile(new URL("preview-sw.js", import.meta.url));
  let script = `
    self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
    self.addEventListener("fetch", e => {
      if (e.request.destination === "worker") {
        e.respondWith(new Response('postMessage("old")', {headers: {"Content-Type": "text/javascript"}}));
      }
    });
  `;
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", req.url === "/" ? "text/html" : "text/javascript");
    res.end(req.url === "/" ? "<title>Camera</title>" : req.url === "/sw.js" ? script : 'postMessage("new")');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const loadDecoder = () => page.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker("/assets/scan.worker-test.js", { type: "module" });
    worker.onmessage = e => { worker.terminate(); resolve(e.data); };
    worker.onerror = e => reject(new Error(e.message));
  }));
  await page.evaluate(async () => {
    const sw = navigator.serviceWorker;
    const controlled = new Promise(resolve => sw.addEventListener("controllerchange", resolve, { once: true }));
    await sw.register("/sw.js");
    await controlled;
  });
  assert.equal(await loadDecoder(), "old");
  script = preview;
  await page.evaluate(async () => {
    const sw = navigator.serviceWorker;
    const changed = new Promise(resolve => sw.addEventListener("controllerchange", resolve, { once: true }));
    await (await sw.getRegistration()).update();
    await changed;
  });
  assert.equal(await loadDecoder(), "new");
});
