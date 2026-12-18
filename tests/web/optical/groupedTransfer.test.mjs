import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readGroups, tintGroups } from "./groupedChroma.mjs";

// Use the web app's existing dev dependency and two independent decoder states.
const web = new URL("../../../apps/web/", import.meta.url);
const jsQR = createRequire(new URL("package.json", web))("jsqr");

async function codec(name) {
  const api = await import(new URL(`src/pkg/airqr_core.js?${name}`, web));
  api.initSync({ module: readFileSync(new URL("src/pkg/airqr_core_bg.wasm", web)) });
  api.init_normal_decoder();
  return api;
}

function read(bytes, width, scale) {
  const size = width * scale;
  const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      const gray = bytes[Math.floor(y / scale) * width + Math.floor(x / scale)];
      rgba.fill(gray, i, i + 3);
    }
  }
  const qr = jsQR(rgba, size, size, { inversionAttempts: "dontInvert" });
  assert.ok(qr);
  return Uint8Array.from(qr.binaryData);
}

test("a single 90/10 payload survives both real AirQR codecs and QR readers", async () => {
  const main = await codec("main");
  const side = await codec("side");
  const input = Uint8Array.from({ length: 16384 }, (_, i) => (i * 73 + (i >> 7)) & 255);
  const split = input.length - Math.floor(input.length / 10);
  const a = new main.LiveQr("main.bin", input.slice(0, split), 2800, "LOW", false);
  const b = new side.LiveQr("side.bin", input.slice(split), 560, "LOW", false);
  const width = 185;
  const corners = {
    topLeftCorner: { x: 8, y: 8 }, topRightCorner: { x: 362, y: 8 },
    bottomLeftCorner: { x: 8, y: 362 }, bottomRightCorner: { x: 362, y: 362 },
  };
  let first, last;
  try {
    for (let frame = 0; frame < 12 && !(first && last); frame++) {
      const labels = a.next_layers(1);
      const data = new Uint8ClampedArray(width * width * 4).fill(255);
      for (let i = 0; i < 177 * 177; i++) {
        const pos = 4 * ((4 + Math.floor(i / 177)) * width + 4 + i % 177);
        data.fill(labels[i + 1] * 255, pos, pos + 3);
      }
      tintGroups({ width, height: width, data }, b.next_layers(1));
      const y = new Uint8ClampedArray(width * width);
      const u = new Uint8ClampedArray(width * width);
      for (let i = 0; i < y.length; i++) {
        const [r, g, blue] = data.subarray(i * 4, i * 4 + 3);
        y[i] = 0.299 * r + 0.587 * g + 0.114 * blue;
        u[i] = 128 + 0.564 * (blue - y[i]);
      }
      if (!first) {
        const result = main.decode_normal_packet(read(y, width, 3));
        if (result.type === "completed") first = result.data;
      }
      if (!last) {
        const grid = readGroups(u, width, width, corners);
        const result = side.decode_normal_packet(read(grid.grayscale, grid.width, 1));
        if (result.type === "completed") last = result.data;
      }
    }
    assert.ok(first && last);
    const digest = data => createHash("sha256").update(data).digest("hex");
    assert.equal(digest(Buffer.concat([first, last])), digest(input));
  } finally {
    a.free();
    b.free();
  }
});
