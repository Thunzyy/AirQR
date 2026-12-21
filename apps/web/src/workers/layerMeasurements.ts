import { qrHeaderLength, sameQrHeader } from "./qrHeader";
import type { ReadResult } from "zxing-wasm/reader";

export type LayerMeasurement = {
  outcome: "sampling" | "skipped" | "exception" | "undetected" | "checksum" | "format" |
    "invalid" | "header" | "foreign" | "accepted" | "base";
  ambiguous: number;
  tested: number;
  dark: number;
  finderErrors: number;
  timingErrors: number;
  formatDisagreements: number;
};

export function newLayerMeasurement(): LayerMeasurement {
  return {
    outcome: "sampling", ambiguous: 0, tested: 0, dark: 0,
    finderErrors: 0, timingErrors: 0, formatDisagreements: 0,
  };
}

// A close alternative matters only for the bits it would change. This is
// uncertainty, not a measured error rate on the unknown payload.
export function measureAmbiguity(planes: LayerMeasurement[], costs: number[], winner: number) {
  let mask = 0;
  const limit = costs[winner] * 1.2;
  for (let k = 0; k < costs.length; k++) {
    if (costs[k] <= limit) mask |= k ^ winner;
  }
  for (let bit = 0; bit < planes.length; bit++) {
    planes[bit].tested++;
    planes[bit].ambiguous += (mask >> bit) & 1;
  }
}

// Compare only known QR structure. Neither the module map nor the format
// bits leave the worker. A set bit represents a white module.
export function measureGrid(plane: LayerMeasurement, labels: Uint8Array, n: number, bit: number) {
  const white = (x: number, y: number) => (labels[y * n + x] >> bit) & 1;
  plane.outcome = "skipped";
  for (let i = 0; i < labels.length; i++) plane.dark += 1 - ((labels[i] >> bit) & 1);
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        const ring = Math.max(Math.abs(x), Math.abs(y)) === 2;
        plane.finderErrors += white(cx + x, cy + y) ^ Number(ring);
      }
    }
  }
  for (let i = 8; i < n - 8; i++) {
    plane.timingErrors += (white(i, 6) ^ (i & 1)) + (white(6, i) ^ (i & 1));
  }
  // The two copies of the 15 format bits skip the timing lines and dark module.
  for (let i = 0; i < 8; i++) {
    plane.formatDisagreements += white(8, i < 6 ? i : i + 1) ^ white(n - 1 - i, 8);
  }
  for (let i = 0; i < 7; i++) {
    plane.formatDisagreements += white(i === 6 ? 7 : i, 8) ^ white(8, n - 1 - i);
  }
}

export function layerOutcome(layer?: Pick<ReadResult, "isValid" | "error" | "bytes">,
                             base?: Uint8Array): LayerMeasurement["outcome"] {
  if (!layer) return "undetected";
  if (!layer.isValid) {
    if (/checksum/i.test(layer.error)) return "checksum";
    if (/format/i.test(layer.error)) return "format";
    return "invalid";
  }
  if (!qrHeaderLength(layer.bytes)) return "header";
  if (base && !sameQrHeader(base, layer.bytes)) return "foreign";
  return "accepted";
}
