// Run after npm run build, on a fresh Chromium profile.
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "vite";

test("preview cleanup respects other apps on the same origin", { timeout: 30000 }, async t => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 4173, strictPort: true, open: false },
    plugins: [{
      name: "other-app",
      configurePreviewServer({ middlewares }) {
        middlewares.use("/other/sw.js", (_, response) => {
          response.setHeader("Content-Type", "application/javascript");
          response.end("self.onactivate = event => event.waitUntil(self.clients.claim())");
        });
        middlewares.use("/other/", (_, response) => {
          response.setHeader("Content-Type", "text/html");
          response.end("<title>Other app</title>");
        });
      },
    }],
  });
  t.after(() => server.close());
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

  for (const entry of ["loopback", "preview", "worker"]) {
    await t.test(entry, async () => {
      const baseURL = entry === "loopback" ? "https://127.0.0.1:4173" : "https://airqr.test:4173";
      const context = await browser.newContext({ baseURL });
      try {
        const other = await context.newPage();
        await other.goto("/other/");
        await other.evaluate(async () => {
          await navigator.serviceWorker.register("/other/sw.js");
          await navigator.serviceWorker.ready;
          await caches.open("airqr-v3");
          const cache = await caches.open("other-app");
          await cache.put("/other/data", new Response("preserved"));
        });
        const workers = [];
        context.on("serviceworker", worker => workers.push(worker.url()));
        let navigations = 0;
        other.on("framenavigated", () => navigations++);
        if (entry !== "worker") {
          const app = await context.newPage();
          await app.goto("/");
        } else {
          // A previously installed root worker can update independently of the page.
          await other.evaluate(() => navigator.serviceWorker.register("/sw.js").then(() => true));
        }
        await other.waitForFunction(async () =>
          !(await caches.has("airqr-v3")) && !(await navigator.serviceWorker.getRegistration("/")),
          undefined, { timeout: 5000 });
        const state = await other.evaluate(async () => ({
          value: await (await caches.match("/other/data"))?.text(),
          scope: (await navigator.serviceWorker.getRegistration("/other/"))?.scope,
        }));
        assert.deepEqual(state, { value: "preserved", scope: baseURL + "/other/" });
        assert.equal(navigations, 0);
        if (entry !== "worker") assert.deepEqual(workers, []);
      } finally {
        await context.close();
      }
    });
  }
});
