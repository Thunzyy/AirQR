import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { markedFrame } from "../../../apps/web/src/features/scanner/temporalQr.ts";
import { initSync, LiveQr } from "../../../apps/web/src/pkg/airqr_core.js";

globalThis.ImageData = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
};

initSync({ module: readFileSync(new URL("../../../apps/web/src/pkg/airqr_core_bg.wasm", import.meta.url)) });
const bytes = randomBytes(5 * 1024 * 1024);
const source = new LiveQr("temporal.bin", bytes, 2936, "LOW", false);
console.error("temporal.bin  5242880 bytes  SHA-256", createHash("sha256").update(bytes).digest("hex"));
const qr = new ImageData(185, 185);
qr.data.fill(255);
const pixels = new Uint32Array(qr.data.buffer);
for (let i = 0; ; ++i) {
  const labels = source.next_layers(1);
  if (labels[0] !== 177) throw Error("Expected QR version 40");
  for (let y = 0; y < 177; y++) {
    for (let x = 0; x < 177; x++) {
      pixels[(y + 4) * 185 + x + 4] = labels[1 + y * 177 + x] ? 0xffffffff : 0xff000000;
    }
  }
  const frame = markedFrame(qr, i);
  if (!process.stdout.write(Buffer.from(frame.data.buffer))) await once(process.stdout, "drain");
}
