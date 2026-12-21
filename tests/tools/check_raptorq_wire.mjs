// Run from the repository root. Optional argument: an older trusted web pkg directory.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function load(directory) {
  const js = pathToFileURL(resolve(directory, "airqr_core.js"));
  const wasm = readFileSync(resolve(directory, "airqr_core_bg.wasm"));
  const api = await import(js.href);
  api.initSync({ module: wasm });
  return api;
}

const web = await load("apps/web/src/pkg");
const server = await load("services/sync-server/sync_server/runtime/packet_assembler");
const pairs = [[web, server], [server, web]];
if (process.argv[2]) {
  const old = await load(process.argv[2]);
  pairs.push([old, web], [web, old]);
}

// Uncompressed AirQR payload, one-byte filename A, binary file.
const payload = Buffer.alloc(65542);
payload.set([0, 0, 0, 0, 1, 65]);
for (let i = 6; i < payload.length; i++) payload[i] = i % 251;

for (const size of [250, 800, 2275]) {
  const expected = web.generate_raptorq_packets_raw(payload, size, 1.25);
  for (const [source, receiver] of pairs) {
    const actual = source.generate_raptorq_packets_raw(payload, size, 1.25);
    assert.deepEqual(actual, expected);
    const [meta, packets] = actual;
    assert.equal(meta.totalPackets, Math.ceil(payload.length / meta.packetSize * 1.25));
    assert.equal(meta.totalPackets, packets.length);
    receiver.init_normal_decoder();
    let result;
    for (const [index, packet] of packets.entries()) {
      if (index % 10 === 0) continue;
      const header = Buffer.alloc(6);
      header.writeUInt32BE(meta.totalSize);
      header.writeUInt16BE(meta.packetSize, 4);
      result = receiver.decode_normal_packet(Buffer.concat([header, packet.packetId, packet.data]));
      if (result.type === "completed") break;
    }
    assert.equal(result.type, "completed");
    assert.equal(result.filename, "A");
    assert.deepEqual(Buffer.from(result.data), payload.subarray(6));
  }
  console.log("Requested size", size, "passed", pairs.length, "cross-decoder checks");
}
