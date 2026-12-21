import type { WireValue } from "../../parse/wire";
import type { BinaryData } from "../../utils/binaryData";
import { gridReport, type GridReport } from "../../workers/gridReport";
import { PreviewGrids } from "./previewGrids";
import { extractScanPacketTransportIdentity } from "../../utils/scanProgress";
import type { ScanWorkerScanResultMessage } from "../../workers/scanWorkerMessages";

// The optical preview supplies the nonce only on a direct /scanner?stats=1 visit.
export function previewStatsToken() {
  if (window.location.pathname !== "/scanner" ||
      new URLSearchParams(window.location.search).get("stats") !== "1") return;
  return document.querySelector<HTMLMetaElement>('meta[name="airqr-stats"]')?.content;
}

export class PreviewStats {
  private seen = new Set<string>();
  private reads = 0;
  private matched = 0;
  private maxPackets = 0;
  private extra = 0;
  private threeLayers = 0;
  private accepted = [0, 0];
  private checksum = [0, 0];
  private pitch = 0;
  private gain = 0;
  private upload?: Promise<boolean>;
  private grids?: PreviewGrids;
  report?: GridReport;

  readonly compareGrids: boolean;

  constructor(compareGrids = false) {
    this.compareGrids = compareGrids;
    if (compareGrids) this.grids = new PreviewGrids();
  }

  record({ found, binaryData, extraPackets = [], calibration, location }: ScanWorkerScanResultMessage, raw?: WireValue) {
    if (!found || !binaryData || this.upload) return;
    this.reads++;
    if (calibration?.status === "matched") this.matched++;
    const optical = calibration?.optical;
    if (calibration?.layers === 3 && optical && location) {
      this.threeLayers++;
      if (raw) this.grids?.record(raw, binaryData, optical.modules);
      const { topLeftCorner: a, topRightCorner: b } = location;
      this.pitch += Math.hypot(b.x - a.x, b.y - a.y) / optical.modules;
      this.gain += optical.gain;
      optical.outcomes.forEach((value, i) => {
        if (value === "accepted") this.accepted[i]++;
        if (value === "checksum") this.checksum[i]++;
      });
    }
    this.maxPackets = Math.max(this.maxPackets, 1 + extraPackets.length);
    // Several camera exposures can contain the same QR. Credit each symbol
    // to the first plane that delivered it, keeping IDs on the device.
    for (const [index, packet] of [binaryData, ...extraPackets].entries()) {
      const { sessionId, chunkId, packetIndex } = extractScanPacketTransportIdentity(packet);
      if (packetIndex === undefined) continue;
      const key = [sessionId, chunkId, packetIndex].join("/");
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      if (index > 0) this.extra++;
    }
  }

  summary() {
    return {
      reads: this.reads, matched: this.matched, maxPackets: this.maxPackets,
      primary: this.seen.size - this.extra, extra: this.extra,
      threeLayers: this.threeLayers,
      accepted2: this.accepted[0], accepted3: this.accepted[1],
      checksum2: this.checksum[0], checksum3: this.checksum[1],
      pixelsPerModule100: Math.round(100 * this.pitch / (this.threeLayers || 1)),
      gain100: Math.round(100 * this.gain / (this.threeLayers || 1)),
    };
  }

  send(size: number, seconds: number, filename?: string, file?: BinaryData) {
    const token = previewStatsToken();
    if (!token || !this.reads) return Promise.resolve(false);
    return this.upload ??= this.submit(token, size, seconds, filename, file);
  }

  private async submit(token: string, size: number, seconds: number, filename?: string, file?: BinaryData) {
    if (this.grids) this.report = await this.grids.compare(filename, file).catch(() => gridReport([]));
    return fetch(window.location.origin + "/api/scan-stats", {
      method: "POST", credentials: "omit", cache: "no-store",
      keepalive: true, redirect: "error",
      headers: { "Content-Type": "application/json", "X-AirQR-Metrics": token },
      body: JSON.stringify({ ...this.summary(), grid: this.report, size, ms: Math.round(seconds * 1000) }),
    }).then(response => response.status === 204, () => false);
  }
}
