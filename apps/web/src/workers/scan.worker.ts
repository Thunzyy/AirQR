// High-performance QR Scanner Worker using zxing-wasm
// zxing-wasm is ZXing C++ compiled to WebAssembly - near-native speed
import { localizationImage } from "./cameraChroma";
import { ColorFusion } from "./colorFusion";
import type { GridReference } from "./gridComparison";
import { lumaPlane, timingAligned } from "./livePlanes";
import { gridOptions, readLayers } from "./readQrLayers";
import { qrHeaderLength } from "./qrHeader";
import { readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import { asWireBoolean, asWireFiniteNumber } from "../parse/wire";
import type { Calibration, ScanWorkerLocation, ScanWorkerRequest, ScanWorkerScanResultMessage } from "./scanWorkerMessages";

// Reader options optimized for QR codes
const readerOptions: ReaderOptions = {
  formats: ["QRCode"],
  tryHarder: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

const trackingWindow = 12;
type Geometry = { location: ScanWorkerLocation; version: number; remaining: number; color: boolean; missed?: boolean };
let previousFrame: { width: number; height: number; x: number; y: number } | undefined;
let tracked: Geometry | undefined;
let gridReference: GridReference | undefined;
const fusion = new ColorFusion();

self.onmessage = async (e: MessageEvent<ScanWorkerRequest>) => {
  const { type } = e.data;

  if (type === "TERMINATE") {
    self.close();
    return;
  }

  if (type === "WARMUP") {
    try {
      const warmupWidth = 4;
      const warmupHeight = 4;
      const rgba = new Uint8ClampedArray(warmupWidth * warmupHeight * 4);
      rgba.fill(255);
      const imageData = new ImageData(rgba, warmupWidth, warmupHeight);
      await readBarcodes(imageData, readerOptions);
      self.postMessage({ type: "WARMUP_COMPLETE" });
    } catch (err) {
      self.postMessage({ type: "WARMUP_ERROR", error: String(err) });
    }
    return;
  }

  if (type === "SCAN" || !type) {
    try {
      const { grayscale, data, width, height, tryHarder, requestId, measurePalette } = e.data;
      if (measurePalette && e.data.gridReference) gridReference = e.data.gridReference;
      const reference = measurePalette ? gridReference : undefined;
      const fuse = fusion.begin(performance.now());
      const x = e.data.regionX ?? 0, y = e.data.regionY ?? 0;
      if (previousFrame && tracked) {
        const previous = previousFrame;
        if (tracked.missed || (e.data.regionX !== undefined && e.data.regionY !== undefined)) {
          // A crop changes only the origin. Keep a verified quad even when
          // localization on the smaller image would fail in dim light.
          if (previous.x !== x || previous.y !== y) {
            for (const point of Object.values(tracked.location)) {
              point.x += previous.x - x;
              point.y += previous.y - y;
            }
          }
        } else if (previous.width !== width || previous.height !== height || previous.x || previous.y) {
          tracked = undefined;
        }
      }
      previousFrame = { width, height, x, y };
      const parsedRequestId = asWireFiniteNumber(requestId);
      const parsedTryHarder = asWireBoolean(tryHarder);
      if (parsedTryHarder !== undefined && readerOptions.tryHarder !== parsedTryHarder) {
        readerOptions.tryHarder = parsedTryHarder;
      }
      let imageData: ImageData;

      if (e.data.temporalGrid && grayscale && width === 185 && height === 185 &&
          grayscale.length === width * height) {
        const image = new ImageData(width, height);
        const pixels = new Uint32Array(image.data.buffer);
        for (let i = 0; i < pixels.length; i++) pixels[i] = 0xff000000 | (grayscale[i] * 0x010101);
        const [qr] = await readBarcodes(image, gridOptions);
        const binaryData = qr?.bytes && qrHeaderLength(qr.bytes) === 6 ? qr.bytes : undefined;
        self.postMessage({
          type: "SCAN_RESULT", requestId: parsedRequestId, found: !!binaryData, binaryData,
        });
        return;
      }

      if (grayscale && tracked && tracked.remaining > 0) {
        const geometry = tracked;
        const plane = lumaPlane(grayscale, width, height, geometry.location, geometry.version);
        if (plane) {
          const [qr] = await readBarcodes(plane, gridOptions).catch(() => []);
          if (qr?.bytes && qrHeaderLength(qr.bytes) === 6) {
            tracked = { ...geometry, remaining: geometry.remaining - 1 };
            self.postMessage({
              type: "SCAN_RESULT", found: true, requestId: parsedRequestId,
              binaryData: qr.bytes, location: geometry.location, format: qr.format,
            });
            return;
          }
        }
      }

      // Reacquire from the same frame when direct sampling fails.
      if (grayscale) {
        // Convert grayscale to RGBA for zxing-wasm
        imageData = new ImageData(width, height);
        const pixels = new Uint32Array(imageData.data.buffer);
        for (let i = 0; i < grayscale.length; i++) {
          pixels[i] = 0xff000000 | grayscale[i] * 0x010101;
        }
      } else if (data) {
        // Direct RGBA data
        imageData = new ImageData(new Uint8ClampedArray(data), width, height);
      } else {
        const missingData: ScanWorkerScanResultMessage = {
          type: "SCAN_RESULT",
          found: false,
          error: "No image data provided",
        };
        if (parsedRequestId !== undefined) {
          missingData.requestId = parsedRequestId;
        }
        self.postMessage(missingData);
        return;
      }

      // Re-sample the previous quad only after a verified AirQR frame.
      // Reacquire on the same image if the strip or the first plane is lost.
      if (!grayscale && tracked && tracked.remaining > 0) {
        const geometry = tracked;
        tracked = undefined;
        const strip: Calibration = { status: "geometry" };
        const result = await readLayers(imageData, geometry, undefined, measurePalette, reference, fuse, e.data.captureGrid, strip).catch(() => undefined);
        // A rolling shutter can capture two successive QR codes under a
        // perfectly aligned strip. Give the next exposure one chance at the
        // verified corners. A second miss or lost strip forces localization.
        if (!result && geometry.color && !geometry.missed && geometry.remaining > 1 &&
            strip.status === "matched" && timingAligned(imageData, geometry.location, geometry.version)) {
          tracked = { ...geometry, missed: true, remaining: geometry.remaining - 1 };
          self.postMessage({ type: "SCAN_RESULT", found: false, requestId: parsedRequestId });
          return;
        }
        if (result && (!geometry.color || result.extraPackets?.length || result.calibration?.status === "matched")) {
          // A verified primary and strip are useful even when chroma fails.
          // Refresh the corners on the next exposure instead of repeating
          // localization and color reconstruction on the same pixels.
          const color = geometry.color || result.calibration?.status === "matched";
          if (!color || result.extraPackets?.length) {
            // All four independently verified planes and aligned timing
            // lines confirm a stable view. Renew tracking for another window
            // instead of forcing a full localization during playback.
            const renew = geometry.remaining === 1 && result.extraPackets?.length === 3 &&
              timingAligned(imageData, geometry.location, geometry.version);
            tracked = { ...geometry, color, missed: false, remaining: renew ? trackingWindow : geometry.remaining - 1 };
          }
          if (parsedRequestId !== undefined) result.requestId = parsedRequestId;
          self.postMessage(result);
          return;
        }
      }
      tracked = undefined;
      // Read barcodes using zxing-wasm
      const view = grayscale ? imageData : localizationImage(imageData);
      const optical = view !== imageData;
      const results = await readBarcodes(view, optical ? { ...readerOptions, returnErrors: true } : readerOptions);

      if (results.length > 0) {
        const qr = results[0];

        // Get binary data from the QR code
        const binaryData = qr.bytes || new TextEncoder().encode(qr.text);

        // Convert position to corner points for overlay
        const pos = qr.position;
        const location = pos
          ? {
              topLeftCorner: { x: pos.topLeft.x, y: pos.topLeft.y },
              topRightCorner: { x: pos.topRight.x, y: pos.topRight.y },
              bottomRightCorner: { x: pos.bottomRight.x, y: pos.bottomRight.y },
              bottomLeftCorner: { x: pos.bottomLeft.x, y: pos.bottomLeft.y },
            }
          : null;

        // On dense color QRs the finder geometry can survive a failed
        // checksum. Resample it once and accept only a verified AirQR
        // primary. Never deliver bytes returned with a reader error.
        if (!qr.isValid) {
          const geometry = { location, version: Number(qr.version), remaining: trackingWindow, color: true };
          if (optical && geometry.location && geometry.version >= 1 && geometry.version <= 40) {
            const candidate = { ...geometry, location: geometry.location };
            const recovered = await readLayers(imageData, candidate, undefined, measurePalette, reference, fuse, e.data.captureGrid).catch(() => undefined);
            if (recovered?.calibration?.status === "matched" && recovered.binaryData && qrHeaderLength(recovered.binaryData)) {
              tracked = candidate;
              recovered.requestId = parsedRequestId;
              self.postMessage(recovered);
              return;
            }
          }
          self.postMessage({ type: "SCAN_RESULT", found: false, requestId: parsedRequestId });
          return;
        }
        const foundResult: ScanWorkerScanResultMessage = {
          type: "SCAN_RESULT",
          found: true,
          binaryData,
          location,
          data: qr.text,
          format: qr.format,
        };
        if (location && qrHeaderLength(binaryData)) {
          const geometry = { location, version: Number(qr.version), remaining: trackingWindow, color: false };
          // Chroma failure leaves the normally decoded packet intact.
          if (!grayscale) await readLayers(imageData, geometry, foundResult, measurePalette, reference, fuse, e.data.captureGrid).catch(() => undefined);
          tracked = { ...geometry, color: foundResult.calibration?.status === "matched" };
        }
        if (parsedRequestId !== undefined) {
          foundResult.requestId = parsedRequestId;
        }
        self.postMessage(foundResult);
      } else {
        const emptyResult: ScanWorkerScanResultMessage = {
          type: "SCAN_RESULT",
          found: false,
        };
        if (parsedRequestId !== undefined) {
          emptyResult.requestId = parsedRequestId;
        }
        self.postMessage(emptyResult);
      }
    } catch (err) {
      console.error("zxing-wasm scan error:", err);
      const requestId =
        e.data && "requestId" in e.data
          ? asWireFiniteNumber(e.data.requestId)
          : undefined;
      const errorResult: ScanWorkerScanResultMessage = {
        type: "SCAN_RESULT",
        found: false,
        error: String(err),
      };
      if (requestId !== undefined) {
        errorResult.requestId = requestId;
      }
      self.postMessage(errorResult);
    }
  }
};

// Signal that the worker is ready
self.postMessage({ type: "WORKER_READY" });
