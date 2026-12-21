// Offline diagnostic for synthetic AirQR color GIFs only. The output contains
// the source packets and grids. Never publish a reference for a private file.
// node scripts/grid-reference.mjs test.gif > reference.json
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { GifReader } from "omggif";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";

const require = createRequire(import.meta.url);
const wasmBinary = readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
prepareZXingModule({ overrides: { wasmBinary } });
const bytes = readFileSync(process.argv[2]);
const gif = new GifReader(bytes);
const { width, height } = gif;
const margin = 4;
const size = width - 2 * margin;
const stripe = height - width;
const layers = Math.log2(gif.frameInfo(0).palette_size);
if (stripe !== 4 || ![2, 3, 4].includes(layers) || size < 21 || size > 177 || size % 4 !== 1) {
  throw Error("Expected an original AirQR color GIF at one pixel per module");
}

const rgba = Buffer.alloc(width * height * 4);
const frames = [];
const packets = new Set();
for (let i = 0; i < gif.numFrames(); i++) {
  const info = gif.frameInfo(i);
  if (info.width !== width || info.height !== height || info.has_local_palette || info.transparent_index !== null) {
    throw Error("Expected full frames with one global palette");
  }
  gif.decodeAndBlitFrameRGBA(i, rgba);
  // Read the GIF indices via the exact palette, independently of camera classification.
  const palette = new Map();
  for (let k = 0; k < info.palette_size; k++) {
    palette.set(bytes.readUIntBE(info.palette_offset + 3 * k, 3), k);
  }
  if (palette.size !== 1 << layers) throw Error("Invalid palette");
  const labels = Buffer.alloc(size * size);
  const primary = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y + margin) * width + x + margin;
      const label = palette.get(rgba.readUIntBE((index + stripe * width) * 4, 3));
      if (label === undefined) throw Error("Unknown GIF color");
      labels[y * size + x] = label;
      if (!(label & 1)) primary.fill(0, index * 4, index * 4 + 3);
    }
  }
  const [qr] = await readBarcodes({ data: primary, width, height: width }, {
    formats: ["QRCode"], isPure: true, tryInvert: false, tryRotate: false,
    tryDownscale: false, tryHarder: false, binarizer: "FixedThreshold",
  });
  if (!qr?.isValid || !qr.bytes.length) throw Error("Unreadable primary plane in frame " + i);
  const packet = Buffer.from(qr.bytes).toString("base64");
  if (packets.has(packet)) throw Error("Ambiguous primary packet in frame " + i);
  packets.add(packet);
  frames.push({ packet, labels: labels.toString("base64") });
}
process.stdout.write(JSON.stringify({ size, layers, frames }));
