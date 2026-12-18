import { normalizeScanWorkerMessage, type ScanWorkerScanMessage } from "../../workers/scanWorkerMessages";
import type { Region } from "./scanRegion";

// WebCodecs exposes the Y plane before color conversion. Require native
// orientation and a packed first plane; canvas remains the portable fallback.
export async function copyLuma(video: HTMLVideoElement, region: Region, captured?: VideoFrame) {
  const frame = captured ?? new VideoFrame(video);
  try {
    if ((frame.format !== "I420" && frame.format !== "NV12") ||
        ("rotation" in frame && frame.rotation) || ("flip" in frame && frame.flip) ||
        frame.codedWidth !== video.videoWidth || frame.codedHeight !== video.videoHeight) return;
    const { x, y, w: width, h: height } = region;
    const options = { rect: { x, y, width, height } };
    const buffer = new ArrayBuffer(frame.allocationSize(options));
    const [plane] = await frame.copyTo(buffer, options);
    if (plane.stride !== width) return;
    return new Uint8Array(buffer, plane.offset, width * height);
  } finally {
    if (!captured) frame.close();
  }
}

// Take at most one extra camera frame while the primary decoder is busy.
// Only the primary owns the overlay, the crop and the session header.
export class ExtraFrameDecoder {
  private worker?: Worker;
  private sequence = 0;
  private failed = false;
  private pending = false;

  get available() {
    return !this.failed && !this.pending;
  }

  async submit(video: HTMLVideoElement | Uint8Array<ArrayBuffer>, region: Region, header: Uint8Array,
               accept: (bytes: Uint8Array) => void, observe?: (gray: Uint8Array) => void,
               captured?: VideoFrame) {
    if (!this.available) return;
    this.pending = true;
    const requestId = ++this.sequence;
    try {
      const grid = video instanceof Uint8Array;
      const grayscale = grid ? video : await copyLuma(video, region, captured);
      if (this.sequence !== requestId) return;
      if (!grayscale) {
        this.pending = false;
        return;
      }
      observe?.(grayscale);
      const worker = this.worker ??= new Worker(
        new URL("../../workers/scan.worker.ts", import.meta.url), { type: "module" },
      );
      worker.onerror = () => this.disable();
      worker.onmessage = event => {
        const result = normalizeScanWorkerMessage(event.data);
        if (result?.type !== "SCAN_RESULT" || result.requestId !== requestId ||
            this.sequence !== requestId) return;
        this.pending = false;
        const bytes = result.binaryData;
        if (result.found && bytes && bytes.length === 10 + header[4] * 256 + header[5] &&
            header.every((value, i) => value === bytes[i])) accept(bytes);
      };
      const message: ScanWorkerScanMessage = {
        type: "SCAN", requestId, grayscale, tryHarder: false,
        width: region.w, height: region.h, regionX: region.x, regionY: region.y,
      };
      if (grid) message.temporalGrid = true;
      worker.postMessage(message, [grayscale.buffer]);
    } catch {
      if (requestId === this.sequence) this.disable();
    }
  }

  private disable() {
    this.failed = true;
    this.stop();
  }

  stop() {
    this.sequence++;
    this.pending = false;
    this.worker?.terminate();
    this.worker = undefined;
  }
}
