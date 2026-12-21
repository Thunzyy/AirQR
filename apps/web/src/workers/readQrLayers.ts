import type { FuseColors } from "./colorFusion";
import { compareGrid, type GridReference } from "./gridComparison";
import { qrPlanes } from "./livePlanes";
import readerUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import type { Calibration, ScanWorkerLocation, ScanWorkerScanResultMessage } from "./scanWorkerMessages";
import { layerOutcome } from "./layerMeasurements";

prepareZXingModule({ overrides: { locateFile: () => readerUrl } });

export const gridOptions: ReaderOptions = {
  formats: ["QRCode"], maxNumberOfSymbols: 1, isPure: true,
  binarizer: "FixedThreshold", tryInvert: false, tryRotate: false,
  tryDownscale: false, tryHarder: false,
};

export async function readLayers(image: ImageData, geometry: { location: ScanWorkerLocation; version: number },
                                 base?: ScanWorkerScanResultMessage, measurePalette = false, reference?: GridReference,
                                 fuse?: FuseColors, captureGrid?: "crop" | "full",
                                 calibration: Calibration = { status: "geometry" }) {
  if (base) base.calibration = calibration;
  let result = base;
  let bit = base ? 1 : 0;
  const options = measurePalette ? { ...gridOptions, returnErrors: true } : gridOptions;
  // Keep the reconstructed grid local. Neither ZXing nor packet recovery uses the reference.
  const keep = captureGrid && measurePalette;
  let labels: Uint8Array | undefined;
  let single: Uint8Array | undefined;
  const combine = fuse ? (grid: Uint8Array, confidence: Uint8Array, layers: number) => {
    if (!result?.binaryData) return grid;
    const merged = fuse(result.binaryData, { labels: grid, confidence, layers });
    if (calibration.grid) calibration.grid.captures = merged.captures;
    if ((reference || keep) && merged.captures > 1) single = grid;
    return merged.labels;
  } : undefined;
  let path = 0;
  const capture = reference || keep ? (grid: Uint8Array, method: number) => {
    labels = grid;
    path = method;
  } : undefined;
  for (const plane of qrPlanes(image, geometry.location, geometry.version, !base, calibration, measurePalette, capture, combine)) {
    const measurement = calibration.grid?.planes[bit++];
    if (measurement) measurement.outcome = "exception";
    const [layer] = await readBarcodes(plane, options);
    const outcome = layerOutcome(layer, result?.binaryData);
    if (measurement) measurement.outcome = outcome;
    if (outcome !== "accepted") {
      if (!result) return;
      continue;
    }
    if (!result) {
      result = {
        type: "SCAN_RESULT", found: true, location: geometry.location,
        calibration, binaryData: layer.bytes, data: layer.text, format: layer.format,
      };
    } else {
      (result.extraPackets ??= []).push(layer.bytes);
    }
  }
  if (keep && labels && calibration.layers === 3 && calibration.grid && calibration.palette) {
    // Full frame or crop, then fresh localization or tracked corners.
    const view = (captureGrid === "crop" ? 2 : 0) + (base ? 0 : 1);
    calibration.grid.local = { labels, single, path, view };
  }
  if (reference && labels && result?.binaryData && calibration.grid && calibration.layers) {
    const grid = calibration.grid;
    grid.comparison = compareGrid(reference, result.binaryData, labels, grid.size, calibration.layers);
    if (single && grid.comparison) {
      grid.singleErrors = compareGrid(reference, result.binaryData, single, grid.size, calibration.layers)?.errors;
    }
  }
  return result;
}
