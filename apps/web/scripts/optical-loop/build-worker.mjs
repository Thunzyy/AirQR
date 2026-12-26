// Build just the decoder for an optical trial. Keep Vite's production worker pipeline.
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { build } from "vite";

if (!process.argv[2]) throw Error("Specify a new trial directory");
const trial = resolve(process.argv[2]);
const { output } = await build({
  build: {
    write: false,
    rollupOptions: {
      input: resolve("src/workers/scan.worker.ts") + "?worker&url",
      preserveEntrySignatures: "strict",
      // The app's manual vendor chunks are unrelated to the URL entry.
      output: { manualChunks: () => undefined },
    },
  },
});

// Vite emits the worker and its dependencies as assets. Drop the URL wrapper.
const assets = output.filter(file => file.type === "asset");
const worker = assets.find(file => /^assets\/scan\.worker-[\w-]+\.js$/.test(file.fileName));
if (!worker) throw Error("Missing scan worker");
await mkdir(trial);
await mkdir(join(trial, "assets"));
for (const file of assets) {
  await writeFile(join(trial, file.fileName), file.source, { flag: "wx" });
}
console.log(basename(worker.fileName));
