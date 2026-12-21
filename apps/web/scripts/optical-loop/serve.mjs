// Dev only. Node 24, a clean Vite build in <state>/web and synthetic
// grids-v1.json from grid-reference.mjs in <state>. Never use private files.
import { build } from "vite";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { appendFile, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { livePalette, STRIPE_HEIGHT } from "../../src/workers/livePalette.ts";

const state = resolve(process.argv[2]);
const root = join(state, "web");
const port = Number(process.argv[4] ?? 5191);
const config = join(state, "optical.json");
const nonce = randomBytes(24).toString("hex");
const statsNonce = randomBytes(24).toString("hex");
const reference = await readFile(join(state, "grids-v1.json"));
const { size, layers, frames } = JSON.parse(reference);
if (size !== 129 || layers !== 3 || frames.length !== 159) throw Error("Unexpected test sequence");

// Older trials can still be open. Select the same decoder as /scanner.
const index = await readFile(join(root, "index.html"), "utf8");
const entry = index.match(/src="\/assets\/(index-[\w-]+\.js)"/)?.[1];
if (!entry) throw Error("Missing Vite entry point");
const app = await readFile(join(root, "assets", entry), "utf8");
const worker = app.match(/\/assets\/(scan\.worker-[\w-]+\.js)/)?.[1];
if (!worker || !(await stat(join(root, "assets", worker))).isFile()) throw Error("Missing scan worker");
const version = Number(process.argv[3]);
if (!Number.isSafeInteger(version) || version < 1) throw Error("Specify a positive trial number");
await writeFile(config, JSON.stringify({
  version, worker, strip: STRIPE_HEIGHT, palette: livePalette(3), freeze: null,
}));

// Include the actual scanner tracker without serving project sources.
const [{ output }] = await build({
  configFile: false, publicDir: false, logLevel: "error",
  build: {
    write: false, target: "es2020",
    lib: { entry: fileURLToPath(new URL("capture.mjs", import.meta.url)), formats: ["es"] },
  },
});
const capture = output[0].code;
const previewWorker = await readFile(new URL("preview-sw.js", import.meta.url));
const sequence = await readFile(new URL('sequence.mjs', import.meta.url));
const pages = new Map();
for (const [path, file] of [["/ecran", "screen.html"], ["/boucle", "phone.html"]]) {
  const page = await readFile(new URL(file, import.meta.url), "utf8");
  pages.set(path, page.replace("__preview_nonce__", nonce));
}
pages.set("/mires.html", pages.get("/ecran"));
const types = {
  ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".html": "text/html",
};
const counters = ["stage", "attempts", "videoState", "run", "version", "seq", "w", "h", "analyzed", "found", "known", "compared", "qr", "colors"];
const autoKeys = ["session", "profile", "window", "elapsed", "end", "unique", "triple", "cropped", "decodeMs"];

const integer = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
function valid(batch) {
  const auto = batch?.session !== undefined;
  const measured = batch?.layers !== undefined;
  const n = measured ? batch.layers : 3;
  if (![2, 3, 4].includes(n) || (measured && (!integer(batch.completeReads) || batch.completeReads > batch.compared))) return false;
  const arrays = { errors: n, accepted: n, depth: 3, before: n, after: n, regions: 9 * n,
    confusion: 4 ** n, checks: n, swatches: 24, ids: frames.length };
  if (auto && (!autoKeys.every(k => integer(batch[k])) || batch.profile > 1 || batch.end > 1 ||
      batch.unique > batch.known * (measured ? n : 4) || batch.triple > batch.compared || batch.cropped > batch.analyzed ||
      (!batch.profile && batch.cropped))) return false;
  return batch && Object.keys(batch).length === counters.length + Object.keys(arrays).length + (auto ? autoKeys.length : 0) + (measured ? 2 : 0) &&
    counters.every(k => integer(batch[k])) &&
    Object.entries(arrays).every(([k, length]) =>
      Array.isArray(batch[k]) && batch[k].length === length && batch[k].every(integer)) &&
    batch.stage <= 9 && batch.attempts <= 3 && batch.videoState <= 4 &&
    batch.compared <= batch.known && batch.known <= batch.found && batch.found <= batch.analyzed &&
    batch.ids.reduce((a, b) => a + b, 0) === batch.compared;
}

const statsKeys = ["size", "ms", "reads", "matched", "maxPackets", "primary", "extra",
  "threeLayers", "accepted2", "accepted3", "checksum2", "checksum3", "pixelsPerModule100", "gain100"];
const gridKeys = ["source", "sampled", "compared", "distinct", "modules", "fused"];
const gridArrays = { errors: 3, toDark: 3, regions: 27, confusion: 64, before: 3, after: 3,
  paths: 3, swatches: 24, views: 4, viewErrors: 12, belowOnePercent: 3 };
const sum = values => values.reduce((a, b) => a + b, 0);
function validGrid(grid, reads) {
  if (!grid || Object.keys(grid).length !== gridKeys.length + Object.keys(gridArrays).length ||
      !gridKeys.every(k => integer(grid[k])) ||
      !Object.entries(gridArrays).every(([k, length]) =>
        Array.isArray(grid[k]) && grid[k].length === length && grid[k].every(integer))) return false;
  const { sampled, compared, distinct, fused, modules, source } = grid;
  const cells = compared * modules ** 2;
  return sampled <= Math.min(reads, 256) && compared <= sampled && distinct <= compared && fused <= compared &&
    (compared ? source >= 1 && source <= 3 && distinct > 0 && modules >= 21 && modules <= 177 && modules % 4 === 1
      : source === 0 && modules === 0) &&
    sum(grid.confusion) === cells && sum(grid.paths) === compared && sum(grid.views) === compared &&
    grid.viewErrors.every((v, i) => v <= grid.views[Math.floor(i / 3)] * modules ** 2) &&
    grid.swatches.every(v => v <= 255 * compared) &&
    grid.errors.every((v, i) => v <= cells && grid.toDark[i] <= v &&
      grid.belowOnePercent[i] <= compared && sum(grid.viewErrors.filter((_, j) => j % 3 === i)) === v &&
      sum(grid.regions.slice(9 * i, 9 * i + 9)) === v &&
      grid.before[i] <= fused * modules ** 2 && grid.after[i] <= Math.min(v, fused * modules ** 2));
}
function validStats(batch) {
  return batch && Object.keys(batch).length === statsKeys.length + Number(batch.grid !== undefined) &&
    (batch.grid === undefined || validGrid(batch.grid, batch.threeLayers)) &&
    statsKeys.every(k => integer(batch[k])) &&
    batch.reads > 0 && batch.matched <= batch.reads &&
    batch.threeLayers <= batch.matched && batch.gain100 <= 100 &&
    batch.accepted2 + batch.checksum2 <= batch.threeLayers &&
    batch.accepted3 + batch.checksum3 <= batch.threeLayers &&
    batch.maxPackets >= 1 && batch.maxPackets <= 4 &&
    batch.primary <= batch.reads && batch.extra <= batch.reads * (batch.maxPackets - 1);
}

const log = join(state, "metrics.jsonl");
const statsLog = join(state, "scan-stats.jsonl");
const logSize = async file => (await stat(file).catch(() => null))?.size ?? 0;
let bytes = await logSize(log) + await logSize(statsLog);
createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  const send = (code, body = "", type = "text/plain") => {
    res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
    res.end(body);
  };
  try {
    const scanStats = path === "/api/scan-stats";
    if (req.method === "POST" && (path === "/api/optical" || scanStats)) {
      const headers = req.headers;
      // The local preview relay rewrites matching HTTPS origins to localhost.
      const sameOrigin = headers["x-forwarded-host"] === "airqr.dev.pgnrd.fr"
        ? headers.origin === "http://localhost"
        : !headers["x-forwarded-host"] && headers.origin === "http://127.0.0.1:" + port;
      if (headers["x-airqr-metrics"] !== (scanStats ? statsNonce : nonce) || !sameOrigin) return send(403);
      if (headers["content-type"] !== "application/json" || !(Number(headers["content-length"]) <= 8192))
        return send(413);
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return send(413);
      }
      const batch = JSON.parse(body);
      if (!(scanStats ? validStats(batch) : valid(batch))) return send(400);
      if (bytes >= 32 * 1024 * 1024) return send(507);
      const line = JSON.stringify({ time: Date.now(), ...batch }) + "\n";
      bytes += line.length;
      await appendFile(scanStats ? statsLog : log, line, { mode: 0o600 });
      return send(204);
    }
    if (!["GET", "HEAD"].includes(req.method)) return send(405);
    if (path === "/scanner" && new URLSearchParams(req.url.slice(path.length)).get("stats") === "1") {
      const html = await readFile(join(root, "index.html"), "utf8");
      const meta = `<meta name="airqr-stats" content="${statsNonce}">`;
      return send(200, html.replace("</head>", meta + "</head>"), "text/html; charset=utf-8");
    }
    if (path === "/assets/optical-sequence.js") return send(200, sequence, types[".js"]);
    if (path === "/capture.js") return send(200, capture, types[".js"]);
    if (path === "/sw.js") return send(200, previewWorker, types[".js"]);
    if (pages.has(path)) return send(200, pages.get(path), "text/html; charset=utf-8");
    if (path === "/optical.json") return send(200, await readFile(config), "application/json");
    if (path === "/assets/grids-v1.json") return send(200, reference, "application/json");
    const file = ["/", "/decoder", "/scanner", "/history", "/settings"].includes(path) ? "/index.html" : path;
    const type = types[extname(file)];
    if (!type || !/^\/(?:assets\/(?:fonts\/)?|icons\/)?[\w-][\w.-]*$/.test(file)) return send(404);
    return send(200, await readFile(join(root, file)), type);
  } catch (error) {
    return send(error.code === "ENOENT" ? 404 : error instanceof SyntaxError ? 400 : 500);
  }
}).listen(port, "127.0.0.1");
