import type { GridComparison, GridReference } from "./gridComparison";
import type { LayerMeasurement } from "./layerMeasurements";
import { sameQrHeader } from "./qrHeader";
import {
  asUint8Array,
  asWireBoolean,
  asWireFiniteNumber,
  asWireObject,
  asWireString,
  isWireArray,
  isWireObject,
  type WireValue,
} from "../parse/wire";

export type ScanWorkerCornerPoint = { x: number; y: number };

export type ScanWorkerLocation = {
  topLeftCorner: ScanWorkerCornerPoint;
  topRightCorner: ScanWorkerCornerPoint;
  bottomRightCorner: ScanWorkerCornerPoint;
  bottomLeftCorner: ScanWorkerCornerPoint;
};

export type ScanWorkerWarmupMessage = { type: "WARMUP" };
export type ScanWorkerTerminateMessage = { type: "TERMINATE" };
export type ScanWorkerScanMessage = {
  type: "SCAN";
  requestId?: number;
  regionX?: number;
  regionY?: number;
  grayscale?: Uint8Array;
  temporalGrid?: boolean;
  measurePalette?: boolean;
  captureGrid?: "crop" | "full";
  gridReference?: GridReference;
  data?: Uint8ClampedArray | ArrayBuffer;
  width: number;
  height: number;
  tryHarder?: boolean;
};

export type ScanWorkerRequestMessage =
  | ScanWorkerWarmupMessage
  | ScanWorkerTerminateMessage
  | ScanWorkerScanMessage;

export type ScanWorkerRequest = ScanWorkerRequestMessage;

export type ScanWorkerReadyMessage = { type: "WORKER_READY" };
export type ScanWorkerWarmupCompleteResponse = { type: "WARMUP_COMPLETE" };
export type ScanWorkerWarmupErrorResponse = {
  type: "WARMUP_ERROR";
  error: string;
};
// Opt-in worker diagnostics for the eight-color strip. Never forward these
// camera samples to the scanner state or history during normalization.
export type PaletteMeasurement = {
  reason: "clipped" | "contrast" | "chroma" | "error" | "matched";
  rgb: number[];
  verticalDelta: number[];
};

export type Calibration = {
  modules?: number;
  palette?: PaletteMeasurement;
  // Only these aggregate-safe fields survive normalization on the preview.
  optical?: {
    modules: number;
    gain: number;
    outcomes: ("accepted" | "checksum" | "other")[];
  };
  grid?: {
    size: number;
    gain: number;
    planes: LayerMeasurement[];
    comparison?: GridComparison | null;
    captures?: number;
    singleErrors?: number[];
    local?: { labels: Uint8Array; single?: Uint8Array; path: number; view: number };
  };
  status: "geometry" | "clipped" | "unmatched" | "matched";
  layers?: number;
};

export type ScanWorkerScanResultMessage = {
  type: "SCAN_RESULT";
  found: boolean;
  requestId?: number;
  binaryData?: Uint8Array;
  extraPackets?: Uint8Array[];
  calibration?: Calibration;
  location?: ScanWorkerLocation | null;
  data?: string;
  format?: string;
  error?: string;
};

export type ScanWorkerResponseMessage =
  | ScanWorkerReadyMessage
  | ScanWorkerWarmupCompleteResponse
  | ScanWorkerWarmupErrorResponse
  | ScanWorkerScanResultMessage;

export type ScanWorkerResponse = ScanWorkerResponseMessage;

function parseCornerPoint(value: WireValue | undefined): ScanWorkerCornerPoint | null {
  if (!isWireObject(value)) {
    return null;
  }
  const x = asWireFiniteNumber(value.x);
  const y = asWireFiniteNumber(value.y);
  if (x === undefined || y === undefined) {
    return null;
  }
  return { x, y };
}

function parseLocation(value: WireValue | undefined): ScanWorkerLocation | null {
  if (!isWireObject(value)) {
    return null;
  }
  const topLeftCorner = parseCornerPoint(value.topLeftCorner);
  const topRightCorner = parseCornerPoint(value.topRightCorner);
  const bottomRightCorner = parseCornerPoint(value.bottomRightCorner);
  const bottomLeftCorner = parseCornerPoint(value.bottomLeftCorner);
  if (!topLeftCorner || !topRightCorner || !bottomRightCorner || !bottomLeftCorner) {
    return null;
  }
  return { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner };
}

export function normalizeScanWorkerMessage(
  rawMessage: WireValue,
): ScanWorkerResponse | null {
  const message = asWireObject(rawMessage);
  const type = asWireString(message.type);

  if (type === "WORKER_READY" || type === "WARMUP_COMPLETE") {
    return { type };
  }

  if (type === "WARMUP_ERROR") {
    const error = asWireString(message.error);
    if (error === undefined) {
      return null;
    }
    return {
      type,
      error,
    };
  }

  if (type !== "SCAN_RESULT" && message.found === undefined) {
    return null;
  }

  const found = asWireBoolean(message.found);
  if (found === undefined) {
    return null;
  }

  const binaryData = asUint8Array(message.binaryData);
  if (found && !binaryData) {
    return null;
  }

  const result: ScanWorkerScanResultMessage = {
    type: "SCAN_RESULT",
    found,
    location: message.location === null ? null : parseLocation(message.location),
  };

  const requestId = asWireFiniteNumber(message.requestId);
  if (requestId !== undefined) {
    result.requestId = requestId;
  }
  if (binaryData) {
    result.binaryData = binaryData;
    const diagnostic = message.calibration;
    if (isWireObject(diagnostic)) {
      const status = diagnostic.status;
      const layers = diagnostic.layers;
      if (status === "clipped" || status === "geometry" || status === "unmatched") {
        result.calibration = { status };
      } else if (status === "matched" && (layers === 2 || layers === 3 || layers === 4)) {
        result.calibration = { status, layers };
        const size = asWireFiniteNumber(diagnostic.modules);
        if (size && size >= 21 && size <= 177 && (size - 17) % 4 === 0) {
          result.calibration.modules = size;
        }
        const grid = diagnostic.grid;
        if (isWireObject(grid) && isWireArray(grid.planes) && grid.planes.length === layers) {
          const modules = asWireFiniteNumber(grid.size), gain = asWireFiniteNumber(grid.gain);
          if (modules && Number.isInteger(modules) && modules >= 21 && modules <= 177 &&
              gain !== undefined && gain >= 0 && gain <= 1) {
            result.calibration.optical = {
              modules, gain,
              outcomes: grid.planes.slice(1).map(plane => {
                const outcome = isWireObject(plane) ? plane.outcome : undefined;
                return outcome === "accepted" || outcome === "checksum" ? outcome : "other";
              }),
            };
          }
        }
      }
    }
    if (isWireArray(message.extraPackets)) {
      for (const item of message.extraPackets.slice(0, 3)) {
        const bytes = asUint8Array(item);
        if (bytes && sameQrHeader(binaryData, bytes)) {
          (result.extraPackets ??= []).push(bytes);
        }
      }
    }
  }
  const data = asWireString(message.data);
  if (data !== undefined) {
    result.data = data;
  }
  const format = asWireString(message.format);
  if (format !== undefined) {
    result.format = format;
  }
  const error = asWireString(message.error);
  if (error !== undefined) {
    result.error = error;
  }
  return result;
}

export function isScanWorkerResponse(
  value: WireValue,
): value is ScanWorkerResponseMessage {
  return normalizeScanWorkerMessage(value) !== null;
}

export function hasScanWorkerResponseType<TType extends ScanWorkerResponseMessage["type"]>(
  value: WireValue,
  type: TType,
): value is Extract<ScanWorkerResponseMessage, { type: TType }> {
  const normalized = normalizeScanWorkerMessage(value);
  return normalized !== null && normalized.type === type;
}
