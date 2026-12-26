// Run from apps/web with node scripts/bench-scan-resume.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

// Expose the transport only in the in-memory benchmark bundle.
const source = readFileSync('src/services/scanWebSocketSyncService.ts', 'utf8');
const { outputFiles } = buildSync({
  stdin: {
    contents: source + '\nexport { ScanSessionTransport, buildPacketKey };',
    resolveDir: 'src/services',
    loader: 'ts',
  },
  define: { 'import.meta.env': '{}' },
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});
const { ScanSessionTransport, buildPacketKey } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

for (const size of [128, 10_000]) {
  for (const fragmented of [false, true]) {
    const session = new ScanSessionTransport('', {}, {}, () => {});
    const missing = fragmented ? [] : [[0, size - 1]];
    const keys = [];
    for (let i = 0; i < size; i++) {
      const packetIndex = fragmented ? 2 * i : i;
      const packetKey = buildPacketKey(0, packetIndex);
      keys.push(packetKey);
      session.packetStore.set(packetKey, {
        packetKey, packetIndex, chunkId: 0, packet: new Uint8Array(1000), flags: 0,
      });
      if (fragmented) missing.push([packetIndex, packetIndex]);
    }
    const message = { chunkStates: [{ chunkId: 0, lastContiguous: -1, receivedCount: size, missing }] };
    const times = [];
    for (let run = -2; run < 5; run++) {
      const start = performance.now();
      session.rebuildSendQueueFromResume(message);
      const elapsed = performance.now() - start;
      assert.deepEqual(session.sendQueue, keys);
      assert.equal(session.packetStore.size, size);
      if (run >= 0) times.push(elapsed);
    }
    const median = times.sort((a, b) => a - b)[2];
    console.log(`${size} packets, ranges=${missing.length}, median ${median.toFixed(3)} ms`);
  }
}
