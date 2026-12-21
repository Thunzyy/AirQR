import { qrHeaderLength } from "../../workers/qrHeader";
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
  private smallColorMisses = 0;
  private requestedTrack?: MediaStreamTrack;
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

  // Upgrade the capture, never the canvas. Try once per live track and
  // keep its camera selection, frame rate, torch and other constraints.
  async improveColorCapture(track: MediaStreamTrack) {
    if (this.smallColorMisses < 3 || this.requestedTrack === track || track.readyState !== "live" ||
        !track.applyConstraints || !track.getConstraints) return;
    this.requestedTrack = track;
    const short = Math.min(this.width, this.height);
    if (short >= 1440) return;
    try {
      const current = track.getConstraints();
      const { width = {}, height = {} } = current;
      if (!(width instanceof Object) || !(height instanceof Object) ||
          width.exact || width.max || height.exact || height.max) return;
      const target = short < 1080 ? [1920, 1080] : [2560, 1440];
      if (Number(width.ideal) < Number(height.ideal)) target.reverse();
      await track.applyConstraints({
        ...current, width: { ...width, ideal: target[0] }, height: { ...height, ideal: target[1] },
      });
    } catch {
      // The current stream is still usable if the device declines the request.
    }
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
      this.smallColorMisses = 0;
    }
    return this.region;
  }

  accept({ found, location, binaryData, calibration, extraPackets }: ScanWorkerScanResultMessage) {
    const rect = this.region;
    if (!found || !location) {
      // Motion can take the QR completely outside a color crop. Reacquire
      // on the next exposure without interrupting monochrome recovery.
      if ((this.color && rect) || ++this.misses >= (this.temporal.active ? 160 : 3)) {
        this.temporal.reset();
        this.region = undefined;
        this.smallColorMisses = 0;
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
    const headerLength = binaryData && binaryData.length > 10 && qrHeaderLength(binaryData);
    const matched = calibration?.status === "matched";
    const { topLeftCorner: a, topRightCorner: b, bottomLeftCorner: d } = full;
    const sidePixels = Math.min(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - a.x, d.y - a.y));
    const small = calibration?.modules && sidePixels < 4.5 * calibration.modules;
    this.smallColorMisses = headerLength && matched && calibration.layers === 3 && small &&
      (extraPackets?.length ?? 0) < 2 ? this.smallColorMisses + 1 : 0;

    // A verified color GIF can use the same lossless crop as a live QR.
    // The mono fast path still requires the six-byte live header.
    if (!binaryData || !headerLength || (headerLength !== 6 && !matched)) {
      this.region = undefined;
      return full;
    }

    if (this.header?.length !== headerLength || !this.header.every((value, i) => value === binaryData[i])) {
      this.recent = [];
      this.header = binaryData.slice(0, headerLength);
      this.color = false;
    }
    if (matched || extraPackets?.length) {
      this.color = true;
      this.temporal.reset();
      this.exposure.stop();
    }
    this.corners = full;
    this.recordDirect(binaryData);
    if (this.color && rect && !matched) {
      // A readable primary may still have its calibration strip cut off.
      this.region = undefined;
      return full;
    }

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
