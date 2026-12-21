import test from "node:test";
import assert from "node:assert/strict";
import { sequence } from "./sequence.mjs";

test("each layer matches the corresponding primary including wraparound", () => {
  const frames = Array.from({ length: 159 }, (_, i) => {
    const id = (i * 3) % 159 + Math.floor(i / 53);
    const packet = new Uint8Array(35);
    packet[0] = 2;
    packet[34] = id;
    const labels = new Uint8Array(129 ** 2);
    for (let k = 0; k < 3; k++) labels[id - id % 3 + (id + k) % 3] = 1 << k;
    return { packet, labels };
  });
  const ref = { size: 129, layers: 3, frames };
  for (const n of [2, 3, 4]) {
    const packed = sequence(ref, n);
    assert.equal(packed.layers, n);
    assert.equal(new Set(packed.frames.map(f => f.packet[34])).size, 159);
    for (const f of packed.frames) {
      const first = f.packet[34];
      for (let k = 0; k < n; k++) {
        const id = n === 4 ? (first + k) % 159 : first - first % 3 + (first + k) % 3;
        assert.equal(f.labels[id], 1 << k);
      }
    }
  }
  frames[0] = frames[1];
  assert.throws(() => sequence(ref, 4), /Invalid symbol/);
});
