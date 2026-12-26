// From apps/web: node scripts/benchmark-bulk-download.mjs
// Measure entry naming only, excluding fixture creation, checks and ZIP compression.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/utils/history.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { buildBulkDownloadArchiveEntries } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`
);

for (const size of [50, 500, 5000]) {
  for (const same of [false, true]) {
    const files = Array.from({ length: size }, (_, i) => ({
      title: same ? 'report.pdf' : `report-${i}.pdf`,
      mimeType: 'application/pdf',
      data: Uint8Array.of(i, i >> 8),
    }));
    const samples = [];
    for (let run = -1; run < 5; run++) {
      const start = performance.now();
      const entries = buildBulkDownloadArchiveEntries(files);
      if (run >= 0) samples.push(performance.now() - start);
      const names = Object.keys(entries);
      assert.equal(names.length, size);
      files.forEach(({ title, data }, i) => {
        assert.equal(names[i], same && i > 0 ? `report (${i + 1}).pdf` : title);
        assert.equal(entries[names[i]], data);
      });
    }
    const median = samples.sort((a, b) => a - b)[2];
    console.log(size, same ? 'same' : 'distinct', median.toFixed(3), 'ms (median of 5)');
  }
}
