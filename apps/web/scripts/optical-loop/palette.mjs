// Local controller for an already running preview. No HTTP control endpoint.
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { livePalette } from "../../src/workers/livePalette.ts";

const layers = Math.log2(Number(process.argv[3]));
if (![2, 3, 4].includes(layers)) throw Error("Specify a state directory and 4, 8 or 16 colors");
const config = join(process.argv[2], "optical.json");
const trial = JSON.parse(await readFile(config, "utf8"));
if (trial.freeze !== null) throw Error("A fixed frame cannot measure throughput");
trial.version++;
trial.benchmark = livePalette(layers);
const temp = config + "." + process.pid;
await writeFile(temp, JSON.stringify(trial), { flag: "wx", mode: 0o600 });
await rename(temp, config);
console.log("Trial", trial.version, trial.benchmark.length, "colors");
