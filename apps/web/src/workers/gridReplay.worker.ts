// Opt-in diagnostics only. Rebuild the sender's grids after the file has
// already been recovered. This worker has no path back to the decoder.
import init, { encode_streaming_qr_packet, LiveQr } from "../pkg/airqr_core";
import { generate_raptorq_packets_raw } from "../wasm/airqrCoreTyped";
import { buildEncodedPayload } from "../utils/encoderPayload";
import { qrHeaderLength } from "./qrHeader";
import { gridReport, type GridJob } from "./gridReport";
import type { GridReference } from "./gridComparison";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import readerUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

prepareZXingModule({ overrides: { locateFile: () => readerUrl } });
const levels = ["LOW", "MEDIUM", "QUARTILE", "HIGH"];
const view = (p: Uint8Array) => new DataView(p.buffer, p.byteOffset, p.byteLength);

async function fixture() {
  const res = await fetch("/assets/grids-v1.json", { credentials: "omit", redirect: "error" });
  if (!res.ok) return;
  const ref: GridReference = await res.json();
  if (ref.size !== 129 || ref.layers !== 3 || ref.frames.length !== 159) return;
  for (const frame of ref.frames) {
    for (const key of ["packet", "labels"] as const) {
      frame[key] = Uint8Array.from(atob(String(frame[key])), c => c.charCodeAt(0));
    }
  }
  return ref;
}

function gifReference({ samples, filename, data }: GridJob): GridReference | undefined {
  const { packet, size } = samples[0];
  const header = view(packet);
  const count = header.getUint32(27), symbol = header.getUint16(25), total = header.getUint32(21);
  // Only a complete, single-chunk file can be replayed without guessing
  // chunk boundaries. Place hard bounds on work requested by a scanned QR.
  if (header.getUint32(5) !== 0 || header.getUint32(9) !== 1 ||
      packet.subarray(13, 21).some(Boolean) || symbol < 64 || symbol > 2943 ||
      count < 10 || count > 512 || total === 0 || total > symbol * count) return;
  const payload = buildEncodedPayload({ filename, data,
    compressionEnabled: total < data.length + 5 + new TextEncoder().encode(filename).length });
  if (payload.length !== total) return;
  // The encoder rounds the frame budget up. Use the middle of its interval.
  const { packets } = generate_raptorq_packets_raw(payload, symbol, (count - 0.5) * symbol / total);
  if (packets.length !== count) return;
  const width = size + 8;
  const render = (i: number, ecc: string) => encode_streaming_qr_packet(
    packets[i].data, packets[i].packetId, header.getUint32(1), 0, 1, 0,
    total, symbol, count, ecc, 0, 1,
  );
  const ecc = levels.find(level => render(0, level).length === width ** 2);
  if (!ecc) return;
  const frames: GridReference["frames"] = [];
  const wanted = new Set(samples.map(s => s.packet.length >= 35 ? view(s.packet).getUint32(31) : -1));
  for (let start = 0; start < count; start += 3) {
    const group = packets.slice(start, start + 3);
    if (!group.some(p => wanted.has(view(p.packetId).getUint32(0)))) continue;
    const grids = group.map((_, i) => render(start + i, ecc));
    // createColorGif rotates each group. Missing planes repeat its primary.
    for (let primary = 0; primary < group.length; primary++) {
      const p = group[primary];
      if (!wanted.has(view(p.packetId).getUint32(0))) continue;
      const wire = new Uint8Array(35 + p.data.length);
      wire.set(packet.subarray(0, 31));
      wire.set(p.packetId, 31);
      wire.set(p.data, 35);
      const labels = new Uint8Array(size ** 2);
      for (let bit = 0; bit < 3; bit++) {
        const grid = grids[(primary + (bit < grids.length ? bit : 0)) % grids.length];
        for (let y = 0; y < size; y++) {
          const row = (y + 4) * width + 4;
          for (let x = 0; x < size; x++) labels[y * size + x] |= (1 - grid[row + x]) << bit;
        }
      }
      frames.push({ packet: wire, labels });
    }
  }
  return { size, layers: 3, frames };
}

async function liveReference({ samples, filename, data }: GridJob): Promise<GridReference | undefined> {
  const { packet, size } = samples[0];
  const header = view(packet), symbol = header.getUint16(4);
  if (symbol < 64 || symbol > 2943) return;
  const compress = header.getUint32(0) < data.length + 5 + new TextEncoder().encode(filename).length;
  const width = size + 8;
  const pixels = new ImageData(width, width);
  const words = new Uint32Array(pixels.data.buffer);
  words.fill(0xffffffff);
  // Use the real live encoder, including its shared QR mask and repair order.
  // Read back its primary so that pairing never depends on camera timing.
  const wanted = new Set(samples.filter(s => qrHeaderLength(s.packet) === 6)
    .map(s => view(s.packet).getUint32(6)));
  for (const level of levels) {
    const source = new LiveQr(filename, data, symbol, level, compress);
    try {
      const frames: GridReference["frames"] = [];
      for (let i = 0; i < 256 && wanted.size; i++) {
        const frame = source.next_layers(3);
        if (frame[0] !== size) break;
        const labels = frame.subarray(1);
        for (let y = 0; y < size; y++) {
          const row = (y + 4) * width + 4;
          for (let x = 0; x < size; x++) words[row + x] = labels[y * size + x] & 1 ? 0xffffffff : 0xff000000;
        }
        const [qr] = await readBarcodes(pixels, { formats: ["QRCode"], isPure: true,
          binarizer: "FixedThreshold", tryHarder: false, tryRotate: false, tryInvert: false });
        if (!qr?.isValid || qrHeaderLength(qr.bytes) !== 6) return;
        if (wanted.delete(view(qr.bytes).getUint32(6))) frames.push({ packet: qr.bytes, labels });
      }
      if (frames.length) return { size, layers: 3, frames };
    } finally {
      source.free();
    }
  }
}

async function compare(job: GridJob) {
  const { samples } = job;
  const { packet, size } = samples[0];
  const header = qrHeaderLength(packet);
  if (header === 31 && size === 129 && view(packet).getUint32(27) === 159) {
    const reference = await fixture().catch(() => undefined);
    const report = gridReport(samples, reference, 1);
    if (report.compared) return report;
  }
  await init();
  if (header === 31) return gridReport(samples, gifReference(job), 2);
  if (header === 6) return gridReport(samples, await liveReference(job), 3);
  return gridReport(samples);
}

self.onmessage = async ({ data }: MessageEvent<GridJob>) => {
  try {
    self.postMessage(await compare(data));
  } catch {
    self.postMessage(gridReport(data.samples));
  }
};
