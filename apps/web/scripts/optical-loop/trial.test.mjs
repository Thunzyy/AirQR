import test from "node:test";
import assert from "node:assert/strict";
import { Trial } from "./trial.mjs";

function symbol(id) {
  const packet = new Uint8Array(39).subarray(4);
  packet[0] = 2;
  new DataView(packet.buffer, packet.byteOffset).setUint32(31, id);
  return packet;
}

test("repeated packets and duplicate layers never inflate the rate", () => {
  const trial = new Trial(300);
  assert.equal(trial.credit(symbol(0), [symbol(0), symbol(1)]), 2);
  const batch = {};
  trial.finish(batch, 1500);
  assert.deepEqual(batch, { elapsed: 1200, end: 0, window: 0, profile: 1 });
  assert.equal(trial.credit(symbol(0), [symbol(1), symbol(257)]), 1);
  trial.finish(batch, 5100);
  assert.equal(batch.elapsed, 3600);
  assert.equal(batch.end, 1);
  assert.equal(trial.credit(symbol(0)), 1);
});

test("compare in both orders, hold the winner and re-evaluate", () => {
  for (const [counts, best] of [
    [[60, 90, 90, 60], 0], [[60, 90, 90, 92], 1], [[0, 2, 2, 0], 1], [[60, 62, 62, 60], 1],
  ]) {
    const trial = new Trial(0);
    for (let i = 0; i < 10; i++) {
      assert.equal(trial.profile, [1, 0, 0, 1][i] ?? best);
      for (let id = 0; id < counts[i]; id++) trial.credit(symbol(id));
      trial.finish({}, (i + 1) * 4800);
    }
    assert.equal(trial.profile, 1);
    assert.equal(trial.index, 10);
  }
});

test("four-layer trials end before the first repeated packet", () => {
  const trial = new Trial(0, 4);
  const batch = {};
  trial.finish(batch, 2400);
  assert.equal(batch.end, 0);
  trial.finish(batch, 3600);
  assert.equal(batch.end, 1);
});
