// node apps/web/scripts/bench-streaming-decode.mjs
// Time the surplus RaptorQ symbols separately from generation and final assembly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import * as core from "../src/pkg/airqr_core.js";

core.initSync({ module: readFileSync(new URL("../src/pkg/airqr_core_bg.wasm", import.meta.url)) });

function packets(data, chunk, offset, compress) {
  const payload = Buffer.concat([Buffer.of(0, 0, 0, 1, 120), data]); // filename "x"
  const raw = compress
    ? Buffer.concat([Buffer.of(2), deflateRawSync(payload)])
    : Buffer.concat([Buffer.of(0), payload]);
  const [meta, packed] = core.generate_raptorq_packets_raw_packed(raw, 1600, 1.2);
  const header = Buffer.alloc(31);
  header[0] = 2;
  header.writeUInt32BE(42, 1);
  header.writeUInt32BE(chunk, 5);
  header.writeUInt32BE(2, 9);
  header.writeBigUInt64BE(BigInt(offset), 13);
  header.writeUInt32BE(meta.totalSize, 21);
  header.writeUInt16BE(meta.packetSize, 25);
  header.writeUInt32BE(meta.totalPackets, 27);
  return Array.from({ length: meta.totalPackets }, (_, i) => Buffer.concat([
    header,
    packed.packetIds.subarray(packed.packetIdOffsets[i], packed.packetIdOffsets[i + 1]),
    packed.packetData.subarray(packed.packetOffsets[i], packed.packetOffsets[i + 1]),
  ]));
}

const samples = [];
for (const [mib, compress] of [[2, true], [10, false]]) {
  const data = Buffer.alloc(mib * 1024 * 1024);
  let seed = 1234567;
  for (let i = 0; i < (compress ? data.length / 2 : data.length); i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const first = packets(data, 0, 0, compress);
  const [last] = packets(Buffer.of(255), 1, data.length, false);
  for (let run = 0; run < 3; run++) {
    core.init_streaming_decoder();
    let completions = 0;
    let bytes = 0;
    let ready;
    let tail;
    const start = performance.now();
    for (const packet of first) {
      const result = core.decode_streaming_packet(packet);
      tail = result;
      if (result.type === "chunk_completed") {
        ready ??= performance.now();
        completions++;
        bytes += result.chunkData.length;
      }
    }
    const end = performance.now();
    const result = core.decode_streaming_packet(last);
    const totalMs = performance.now() - start;
    const sample = { mib, compress, run, completions, bytes, tailMs: end - ready, totalMs };
    console.log(sample);
    samples.push({ ...sample, tailType: tail.type, hasData: "chunkData" in tail });
    assert.equal(result.type, "completed");
    assert.equal(result.totalPackets, first.length + 1);
    assert.equal(Buffer.compare(result.data, Buffer.concat([data, Buffer.of(255)])), 0);
  }
}

// Print both workloads even when running against a pre-fix bundle.
for (const sample of samples) {
  assert.equal(sample.completions, 1);
  assert.equal(sample.bytes, sample.mib * 1024 * 1024);
  assert.equal(sample.tailType, "progress");
  assert.equal(sample.hasData, false);
}
