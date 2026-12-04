import { chromium } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Renders the store slides from compositor.html.
// - Google Play + feature graphic: French, into play/ (unchanged layout).
// - App Store: one set per language into appstore/<lang>/ at 1290x2796
//   (iPhone 6.9") and appstore/<lang>/1206x2622/ (iPhone 6.3").
// - Mac App Store: appstore-mac/<lang>/ at 2880x1800 from the rendered app pages
//   in source/mac/<lang>/ (flutter test test/parity_visual_capture_test.dart
//   with AIRQR_CAPTURE_WIDTH=1150 AIRQR_CAPTURE_HEIGHT=720 AIRQR_CAPTURE_RATIO=2).
// Drop sharp, unscaled iPhone captures into source/ (French UI) and
// source/en/ (English UI) before rendering: the output is only as sharp as
// those captures. `node render.mjs --only=mac` renders the Mac slides only.

const root = path.dirname(fileURLToPath(import.meta.url));
const htmlUrl = pathToFileURL(path.join(root, "compositor.html")).href;
const STORE_LANGS = ["fr", "en"];
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const SMALL = { width: 1206, height: 2622 };

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function load(lang) {
  await page.goto(`${htmlUrl}?lang=${lang}`, { waitUntil: "load" });
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Captures may be swapped after the load event (language fallback).
    await Promise.all(
      [...document.images].map((img) =>
        img.complete && img.naturalWidth > 0
          ? null
          : new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            }),
      ),
    );
  });
  const broken = await page.$$eval("img", (imgs) =>
    imgs.filter((img) => img.naturalWidth === 0).map((img) => img.src),
  );
  if (broken.length) throw new Error(`Missing images: ${broken.join(", ")}`);
}

async function shoot(selector, dest) {
  await mkdir(path.dirname(dest), { recursive: true });
  await (await page.$(selector)).screenshot({
    path: dest,
    type: "png",
    animations: "disabled",
  });
  console.log(dest);
}

const resizer = await browser.newPage({
  viewport: SMALL,
  deviceScaleFactor: 1,
});

async function downscale(src, dest) {
  await mkdir(path.dirname(dest), { recursive: true });
  // about:blank cannot load file:// URLs, so inline the PNG.
  const data = (await readFile(src)).toString("base64");
  await resizer.setContent(
    `<style>*{margin:0}img{display:block;width:${SMALL.width}px;height:${SMALL.height}px}</style>` +
      `<img src="data:image/png;base64,${data}">`,
  );
  await resizer.waitForFunction(
    () => document.images[0].complete && document.images[0].naturalWidth > 0,
  );
  await resizer.screenshot({ path: dest, type: "png" });
  console.log(dest);
}

// Google Play assets (French only, as before).
if (!only) {
await load("fr");
const playIds = await page.$$eval(".canvas.play, .canvas.feature", (nodes) =>
  nodes.map((node) => node.dataset.id),
);
for (const id of playIds) {
  await shoot(`[data-id="${id}"]`, path.join(root, "play", `${id}.png`));
}

}

// App Store assets, per language.
for (const lang of only ? [] : STORE_LANGS) {
  await load(lang);
  const ids = await page.$$eval(".canvas.store", (nodes) =>
    nodes.map((node) => node.dataset.id),
  );
  for (const id of ids) {
    const big = path.join(root, "appstore", lang, `${id}.png`);
    await shoot(`[data-id="${id}"]`, big);
    await downscale(big, path.join(root, "appstore", lang, "1206x2622", `${id}.png`));
  }
}

// Mac App Store assets, per language.
for (const lang of !only || only === "mac" ? STORE_LANGS : []) {
  await load(lang);
  const ids = await page.$$eval(".canvas.mac", (nodes) =>
    nodes.map((node) => node.dataset.id),
  );
  for (const id of ids) {
    await shoot(`[data-id="${id}"]`, path.join(root, "appstore-mac", lang, `${id}.png`));
  }
}

await browser.close();
