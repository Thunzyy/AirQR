import { test } from "node:test";
import assert from "node:assert/strict";
import { readGroups, tintGroups } from "./groupedChroma.mjs";

test("the 2x2 overlay preserves every base bit and reconstructs the chroma grid", () => {
  const size = 185;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const base = i => (i * 13 + Math.floor(i / size)) % 7 < 3;
  for (let i = 0; i < size * size; i++) {
    rgba.set(base(i) ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
  }
  const labels = Uint8Array.from({ length: 1 + 81 * 81 }, (_, i) => i % 2);
  labels[0] = 81;
  tintGroups({ width: size, height: size, data: rgba }, labels);
  const u = new Uint8Array(size * size);
  for (let i = 0; i < u.length; i++) {
    const [r, g, b] = rgba.subarray(4 * i, 4 * i + 3);
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    assert.equal(y > 128, base(i));
    u[i] = Math.round(128 + 0.564 * (b - y));
  }
  const location = {
    topLeftCorner: { x: 8, y: 8 }, topRightCorner: { x: 362, y: 8 },
    bottomLeftCorner: { x: 8, y: 362 }, bottomRightCorner: { x: 362, y: 362 },
  };
  const grid = readGroups(u, size, size, location);
  for (let i = 0; i < 81 * 81; i++) {
    const x = 13 + (i % 81) * 3;
    const y = 13 + Math.floor(i / 81) * 3;
    assert.equal(grid.grayscale[y * grid.width + x], labels[i + 1] * 255);
  }
  assert.equal(readGroups(u, 1, 1, location), undefined);
  assert.throws(() => tintGroups({ width: 181, height: 181 }, labels), RangeError);
});
