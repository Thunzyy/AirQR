import { TurboExposure } from "./turboExposure";
import type { ScanWorkerCornerPoint, ScanWorkerScanResultMessage } from "../../workers/scanWorkerMessages";

export type Region = { x: number; y: number; w: number; h: number };

// One outstanding request per scanner. Only feed back its matching result.
export class ScanRegion {
  readonly exposure = new TurboExposure();
  private width = 0;
  private height = 0;
  private generation = 0;
  private misses = 0;
  private region?: Region;
  private header?: Uint8Array;
  private color = false;

  get monoHeader() {
    return this.region && !this.color ? this.header : undefined;
  }

  begin(width: number, height: number, generation: number) {
    if (width !== this.width || height !== this.height || generation !== this.generation) {
      this.exposure.stop();
      this.width = width;
      this.height = height;
      this.generation = generation;
      this.header = undefined;
      this.color = false;
      this.region = undefined;
      this.misses = 0;
    }
    return this.region;
  }

  accept({ found, location, binaryData, calibration, extraPackets }: ScanWorkerScanResultMessage) {
    const rect = this.region;
    if (!found || !location) {
      if (++this.misses >= 3) this.region = undefined;
      return;
    }
    const offset = ({ x, y }: ScanWorkerCornerPoint) => ({
      x: x + (rect?.x ?? 0), y: y + (rect?.y ?? 0),
    });
    const full = {
      topLeftCorner: offset(location.topLeftCorner),
      topRightCorner: offset(location.topRightCorner),
      bottomRightCorner: offset(location.bottomRightCorner),
      bottomLeftCorner: offset(location.bottomLeftCorner),
    };
    this.misses = 0;
    // Only track normal packets. Keep scanning the whole scene for other codes.
    if (!binaryData || binaryData[0] !== 0 || binaryData.length <= 10 ||
        binaryData.length !== 10 + binaryData[4] * 256 + binaryData[5]) {
      this.region = undefined;
      return full;
    }

    if (!this.header?.every((value, i) => value === binaryData[i])) {
      this.header = binaryData.slice(0, 6);
      this.color = false;
    }
    if (calibration?.status === "matched" || extraPackets?.length) {
      this.color = true;
      this.exposure.stop();
    }
    this.exposure.record(binaryData);

    const points = Object.values(full);
    const xs = points.map(p => p.x);
    const ys = points.map(p => p.y);
    const left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const side = Math.max(right - left, bottom - top);
    if (!(left >= 0 && top >= 0 && right <= this.width && bottom <= this.height &&
        Math.min(right - left, bottom - top) >= 32)) {
      this.region = undefined;
      return full;
    }

    // Leave room for calibration strips and hand motion. Avoid resizing the
    // canvas or invalidating worker geometry for small movements.
    const margin = Math.ceil(side * 0.1);
    if (rect && left - margin >= rect.x && top - margin >= rect.y &&
        right + margin <= rect.x + rect.w && bottom + margin <= rect.y + rect.h &&
        side >= Math.max(rect.w, rect.h) / 2) return full;

    const pad = Math.ceil(side * 0.16);
    // Subsampled camera formats need even crop origins.
    const x = Math.max(0, Math.floor(left) - pad) & ~1;
    const y = Math.max(0, Math.floor(top) - pad) & ~1;
    const w = Math.min(this.width, Math.ceil(right) + pad) - x;
    const h = Math.min(this.height, Math.ceil(bottom) + pad) - y;
    this.region = w * h < this.width * this.height * 0.85 ? { x, y, w, h } : undefined;
    return full;
  }
}
