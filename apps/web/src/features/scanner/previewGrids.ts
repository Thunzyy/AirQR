import { asUint8Array, asWireFiniteNumber, isWireArray, isWireNumber, isWireObject, type WireValue } from "../../parse/wire";
import { getBinaryDataSize, toUint8Array, type BinaryData } from "../../utils/binaryData";
import { gridReport, type GridJob, type GridReport, type GridSample } from "../../workers/gridReport";

// Keep a bounded, local sample outside scanner state and history. Discard
// camera pixels, retaining only palette indices and the verified primary.
export class PreviewGrids {
  private samples: GridSample[] = [];
  private bytes = 0;

  record(raw: WireValue, packet: Uint8Array, size: number) {
    if (this.samples.length >= 256 || !isWireObject(raw) || !isWireObject(raw.calibration)) return;
    const { grid, palette } = raw.calibration;
    if (!isWireObject(grid) || !isWireObject(grid.local) || !isWireObject(palette)) return;
    const { rgb } = palette;
    if (!isWireArray(rgb) || rgb.length !== 24 ||
        rgb.some(v => !isWireNumber(v) || !Number.isInteger(v) || v < 0 || v > 255)) return;
    const labels = asUint8Array(grid.local.labels), single = asUint8Array(grid.local.single);
    const path = asWireFiniteNumber(grid.local.path);
    const view = asWireFiniteNumber(grid.local.view);
    if (view === undefined || !Number.isInteger(view) || view < 0 || view > 3) return;
    if (!labels || labels.length !== size ** 2 || (single && single.length !== labels.length) ||
        (path !== 0 && path !== 1 && path !== 2)) return;
    this.bytes += packet.length + labels.length + (single?.length ?? 0);
    if (this.bytes > 12 * 1024 * 1024) return;
    this.samples.push({ packet: packet.slice(), size, labels, single, path, view, rgb: rgb.map(Number) });
  }

  async compare(filename?: string, file?: BinaryData): Promise<GridReport> {
    const samples = this.samples;
    this.samples = [];
    const missing = gridReport(samples);
    if (!samples.length || !filename || !file || getBinaryDataSize(file) > 4 * 1024 * 1024) return missing;
    const job: GridJob = { filename, data: await toUint8Array(file), samples };
    const worker = new Worker(new URL("../../workers/gridReplay.worker.ts", import.meta.url), { type: "module" });
    try {
      return await new Promise<GridReport>(resolve => {
        function finish(result: GridReport) {
          window.clearTimeout(timer);
          resolve(result);
        }
        const timer = window.setTimeout(() => finish(missing), 20000);
        worker.onmessage = ({ data }: MessageEvent<GridReport>) => finish(data);
        worker.onerror = worker.onmessageerror = () => finish(missing);
        // Keep the downloaded file intact. Transfer only disposable samples.
        worker.postMessage(job, samples.flatMap(s => s.single
          ? [s.labels.buffer, s.single.buffer] : [s.labels.buffer]));
      });
    } finally {
      worker.terminate();
    }
  }
}
