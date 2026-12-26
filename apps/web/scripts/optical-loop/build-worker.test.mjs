import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the trial contains the decoder and the WASM it references", async t => {
  const parent = await mkdtemp(join(tmpdir(), "airqr-trial-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const trial = join(parent, "trial");
  const run = () => execFileSync(process.execPath, ["scripts/optical-loop/build-worker.mjs", trial], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8", stdio: "pipe",
  });
  const worker = run().trim().split("\n").at(-1);
  assert.match(worker, /^scan\.worker-[\w-]+\.js$/);
  const assets = join(trial, "assets");
  const code = await readFile(join(assets, worker), "utf8");
  const wasm = code.match(/\/assets\/(zxing_reader-[\w-]+\.wasm)/)?.[1];
  assert.ok(wasm);
  assert.deepEqual((await readdir(assets)).sort(), [worker, wasm]);
  assert.throws(run, /EEXIST/);
  assert.equal(await readFile(join(assets, worker), "utf8"), code);
});
