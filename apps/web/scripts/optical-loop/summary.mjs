// Local only. Accept one copy of each batch even after a lost response.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const state = process.argv[2];
const simulated = new Set((await readFile(join(state, "synthetic.txt"), "utf8").catch(e => {
  if (e.code === "ENOENT") return "";
  throw e;
})).trim().split(/\s+/));
const records = await readFile(join(state, "metrics.jsonl"), "utf8");
const windows = new Map(), seen = new Set();
const last = new Map();
for (const line of records.slice(0, records.lastIndexOf("\n")).split("\n")) {
  if (!line) continue;
  const r = JSON.parse(line);
  const id = r.run + "/" + r.seq;
  if (!r.session || simulated.has(String(r.run)) || seen.has(id)) continue;
  seen.add(id);
  const key = [r.run, r.version, r.session, r.window].join("/");
  const w = windows.get(key) ?? { rows: [], gap: false };
  if (r.seq !== (last.get(r.run) ?? (r.session - 1)) + 1 && r.seq !== r.session) w.gap = true;
  last.set(r.run, r.seq);
  w.rows.push(r);
  windows.set(key, w);
}
const ratio = (a, b) => b ? Number((a / b).toFixed(3)) : null;
for (const [key, { rows, gap }] of [...windows].slice(-60)) {
  const end = rows.at(-1);
  const sum = fn => rows.reduce((a, r) => a + fn(r), 0);
  const ms = sum(r => r.elapsed);
  const grids = sum(r => r.compared);
  const analyzed = sum(r => r.analyzed);
  const known = sum(r => r.known);
  const complete = !gap && !!end.end && ms >= (end.layers === 4 ? 2800 : 4200) && ms < (end.layers === 4 ? 3900 : 5300) &&
    rows.every(r => r.stage === 5 && r.w === end.w && r.h === end.h && r.profile === end.profile);
  console.log(JSON.stringify({
    time: new Date(end.time), key, complete, comparison: end.window % 10 < 4,
    profile: end.profile ? "scanner" : "full", camera: [end.w, end.h], qr: end.qr,
    analyzed, known, grids, cropped: sum(r => r.cropped),
    accepted: end.accepted.map((_, i) => sum(r => r.accepted[i])),
    layers: end.layers, completeReads: end.layers ? sum(r => r.completeReads) : undefined,
    triple: sum(r => r.triple), errorPct: end.errors.map((_, i) => ratio(100 * sum(r => r.errors[i]), grids * 16641)),
    packetsPerSecond: complete ? ratio(1000 * sum(r => r.unique), ms) : null,
    analyzesPerSecond: ratio(1000 * analyzed, ms), decodeMs: ratio(sum(r => r.decodeMs), analyzed),
  }));
}
