import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { samplePlane } from "./samplePlane.mjs";
import { composeOpticalFrame } from "./composeOpticalFrame.mjs";

const web = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
const { create } = web("qrcode");
const jsQR = web("jsqr");

const corners = {
  topLeftCorner: { x: 16, y: 16 }, topRightCorner: { x: 724, y: 16 },
  bottomLeftCorner: { x: 16, y: 724 }, bottomRightCorner: { x: 724, y: 724 },
};

for (const chroma of [false, true]) {
  test("extracts a low-contrast " + (chroma ? "chroma" : "luminance") + " batch with a shifted midpoint", () => {
    const bytes = randomBytes(chroma ? 586 : 2874);
    const { data, size } = create([{ data: bytes, mode: "byte" }], { errorCorrectionLevel: "L" }).modules;
    assert.equal(size, chroma ? 81 : 177);
    const width = chroma ? 370 : 740;
    const inset = chroma ? 22 : 16;
    const plane = new Uint8Array(width * width);
    for (let y = 0; y < size * 4; y++) {
      for (let x = 0; x < size * 4; x++) {
        const dark = data[(y >> 2) * size + (x >> 2)];
        const pixel = dark ? 60 : chroma ? 84 : 117;
        plane[(y + inset) * width + x + inset] = pixel + (x + y) % 5;
      }
    }
    const grid = samplePlane(plane, width, width, corners, chroma);
    const w = grid.width * 3;
    const image = new Uint8ClampedArray(w * w * 4).fill(255);
    for (let i = 0; i < w * w; i++) {
      const row = Math.floor(i / (w * 3));
      const col = Math.floor(i % w / 3);
      if (!grid.grayscale[row * grid.width + col]) image.fill(0, i * 4, i * 4 + 3);
    }
    assert.deepEqual(Buffer.from(jsQR(image, w, w).binaryData), bytes);
  });
}

test("rejects flat planes, incomplete buffers and invalid projections", () => {
  const plane = new Uint8Array(370 * 370).fill(128);
  assert.equal(samplePlane(plane, 370, 370, corners, true), undefined);
  assert.equal(samplePlane(plane, 370, 369, corners, true), undefined);
  assert.equal(samplePlane(plane, 370, 370, corners), undefined);
  const bad = { ...corners, topLeftCorner: { x: NaN, y: 2 } };
  assert.equal(samplePlane(plane, 370, 370, bad, true), undefined);
});

test("one eight-color symbol preserves three independent QR grids in I420", () => {
  function matrix(length) {
    return create([{ data: randomBytes(length), mode: "byte" }], { errorCorrectionLevel: "L" }).modules.data;
  }
  const main = matrix(2874), u = matrix(586), v = matrix(586);
  const { data } = composeOpticalFrame(main, u, v);
  const yPlane = new Uint8ClampedArray(740 * 740);
  const uPlane = new Uint8ClampedArray(370 * 370);
  const vPlane = new Uint8ClampedArray(370 * 370);
  for (let y = 0; y < 740; y++) {
    for (let x = 0; x < 740; x++) {
      const i = 4 * ((y >> 2) * 185 + (x >> 2));
      const r = data[i], g = data[i+1], b = data[i+2];
      const luma = 0.299*r + 0.587*g + 0.114*b;
      const j = (y >> 1) * 370 + (x >> 1);
      yPlane[y*740+x] = luma;
      uPlane[j] = 128 + 0.564*(b-luma);
      vPlane[j] = 128 + 0.713*(r-luma);
    }
  }
  for (const [plane, expected, n] of [[yPlane, main, 177], [uPlane, u, 81], [vPlane, v, 81]]) {
    const width = Math.sqrt(plane.length);
    const grid = samplePlane(plane, width, width, corners, n === 81);
    for (let i = 0; i < expected.length; i++) {
      const index = (Math.floor(i/n) + 4) * grid.width + i%n + 4;
      assert.equal(grid.grayscale[index], expected[i] ? 0 : 255);
    }
  }
  assert.throws(() => composeOpticalFrame(main, undefined, v), RangeError);
});
