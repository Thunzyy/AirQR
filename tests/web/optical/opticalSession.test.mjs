import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { initSync, generate_raptorq_packets_raw_packed, init_normal_decoder, decode_normal_packet } from "../../../apps/web/src/pkg/airqr_core.js";
import { sessionHeader, packPlane, OpticalSession, SYMBOL } from "./opticalSession.mjs";

initSync({ module: readFileSync(new URL("../../../apps/web/src/pkg/airqr_core_bg.wasm", import.meta.url)) });

const input = randomBytes(32768);
const raw = Buffer.concat([Buffer.from([0,0,0,0,1,65]), input]);
const prefix = sessionHeader(raw.length, randomBytes(8));
const [, packed] = generate_raptorq_packets_raw_packed(raw, SYMBOL, 3);

test("only the main plane opens a session, and repetitions or other nonces are ignored", () => {
  const receive = new OpticalSession();
  const base = packPlane(prefix, packed, 0, 5);
  const side = packPlane(prefix, packed, 5, 1);
  assert.equal(base.length, 2874);
  assert.equal(side.length, 586);
  assert.deepEqual(receive.unpack(side, false), []);
  assert.deepEqual(receive.unpack(base.subarray(1), true), []);
  assert.deepEqual(receive.unpack(side, true), []);
  assert.equal(receive.unpack(base, true).length, 5);
  const other = sessionHeader(raw.length, randomBytes(8));
  assert.deepEqual(receive.unpack(packPlane(other, packed, 5, 1), false), []);
  assert.deepEqual(receive.unpack(packPlane(other, packed, 5, 5), true), []);
  assert.equal(receive.unpack(side, false).length, 1);
  assert.deepEqual(receive.unpack(side, false), []);
  assert.deepEqual(receive.unpack(base, true), []);
  assert.equal(receive.unique, 6);
  assert.throws(() => packPlane(prefix, packed, 99999, 5), RangeError);
  assert.throws(() => sessionHeader(1 << 24, randomBytes(8)), RangeError);
});

for (const color of [true, false]) {
  test("recovers dropped main batches with " + (color ? "partial" : "no") + " chroma", () => {
    init_normal_decoder();
    const receive = new OpticalSession();
    for (let frame = 0; frame < 23; frame++) {
      const start = frame * 7;
      const available = [];
      if (frame % 4 !== 1) available.push(...receive.unpack(packPlane(prefix, packed, start, 5), true));
      if (color) available.push(...receive.unpack(packPlane(prefix, packed, start + 5, 1), false));
      for (const packet of available) {
        const result = decode_normal_packet(packet);
        if (result.type === "completed") {
          assert.deepEqual(Buffer.from(result.data), input);
          return;
        }
      }
    }
    assert.fail("not enough repairs");
  });
}
