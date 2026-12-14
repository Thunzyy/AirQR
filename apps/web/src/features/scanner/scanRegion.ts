import { TemporalQr } from "./temporalQr";
import { TurboExposure } from "./turboExposure";
import type { ScanWorkerLocation, ScanWorkerCornerPoint, ScanWorkerScanResultMessage } from "../../workers/scanWorkerMessages";

export type Region = { x: number; y: number; w: number; h: number };

// One outstanding request per scanner. Only feed back its matching result.
export class ScanRegion {
  readonly exposure = new TurboExposure();
  readonly temporal = new TemporalQr();
  private corners?: ScanWorkerLocation;
  private width = 0;
  private height = 0;
  private generation = 0;
  private misses = 0;
  private region?: Region;
  private header?: Uint8Array;
  private color = false;
  private recent: Uint8Array[] = [];

  // The reconstructed symbol trails the direct decoder by three frames.
  // Keep the entire packet: different files can have the same normal header and ESI.
  recordDirect(packet: Uint8Array) {
    this.exposure.record(packet);
    if (packet.length < 2810 || this.color) return;
    this.recent.push(packet.slice());
    if (this.recent.length > 12) this.recent.shift();
  }

  acceptRecovery(packet: Uint8Array) {
    if (this.recent.some(other => other.length === packet.length &&
        other[9] === packet[9] && other.every((b, i) => b === packet[i]))) return false;
    this.recordDirect(packet);
    return true;
  }

  get monoHeader() {
    return this.region && !this.color ? this.header : undefined;
  }

  recover(gray: Uint8Array, region: Region, header: Uint8Array, now: number) {
    if (header !== this.monoHeader || region !== this.region || !this.corners ||
        header[4] * 256 + header[5] < 2800) return;
    const relative = (p: ScanWorkerCornerPoint) => ({ x: p.x-region.x, y: p.y-region.y });
    return this.temporal.push(gray, region.w, region.h, {
      topLeftCorner: relative(this.corners.topLeftCorner),
      topRightCorner: relative(this.corners.topRightCorner),
      bottomLeftCorner: relative(this.corners.bottomLeftCorner),
      bottomRightCorner: relative(this.corners.bottomRightCorner),
    }, header, now);
  }

  begin(width: number, height: number, generation: number) {
    if (width !== this.width || height !== this.height || generation !== this.generation) {
      this.temporal.reset();
      this.recent = [];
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
      if (++this.misses >= (this.temporal.active ? 160 : 3)) {
        this.temporal.reset();
        this.region = undefined;
      }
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
      this.recent = [];
      this.header = binaryData.slice(0, 6);
      this.color = false;
    }
    if (calibration?.status === "matched" || extraPackets?.length) {
      this.color = true;
      this.temporal.reset();
      this.exposure.stop();
    }
    this.corners = full;
    this.recordDirect(binaryData);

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
