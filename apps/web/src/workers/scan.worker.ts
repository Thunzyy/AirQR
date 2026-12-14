// High-performance QR Scanner Worker using zxing-wasm
// zxing-wasm is ZXing C++ compiled to WebAssembly - near-native speed
import { lumaPlane, qrPlanes } from "./livePlanes";
import readerUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import { asWireBoolean, asWireFiniteNumber } from "../parse/wire";
import type { Calibration, ScanWorkerLocation, ScanWorkerRequest, ScanWorkerScanResultMessage } from "./scanWorkerMessages";

prepareZXingModule({ overrides: { locateFile: () => readerUrl } });

// Reader options optimized for QR codes
const readerOptions: ReaderOptions = {
  formats: ["QRCode"],
  tryHarder: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

const gridOptions: ReaderOptions = {
  formats: ["QRCode"], maxNumberOfSymbols: 1, isPure: true,
  binarizer: "FixedThreshold", tryInvert: false, tryRotate: false,
  tryDownscale: false, tryHarder: false,
};

type Geometry = { location: ScanWorkerLocation; version: number; remaining: number; color: boolean };
let previousFrame = "";
let tracked: Geometry | undefined;

function normalPacket(bytes: Uint8Array) {
  return bytes.length >= 10 && bytes[0] === 0 &&
    bytes.length === 10 + (bytes[4] << 8) + bytes[5];
}

async function readLayers(image: ImageData, geometry: Geometry, base?: ScanWorkerScanResultMessage) {
  const calibration: Calibration = {status:"geometry"};
  if (base) base.calibration = calibration;
  let result = base;
  for (const plane of qrPlanes(image, geometry.location, geometry.version, !base, calibration)) {
    const [layer] = await readBarcodes(plane, gridOptions);
    const bytes = layer?.bytes;
    if (!result) {
      if (!bytes || !normalPacket(bytes)) return;
      result = {
        type: "SCAN_RESULT", found: true, location: geometry.location,
        calibration, binaryData: bytes, data: layer.text, format: layer.format,
      };
    } else {
      const first = result.binaryData!;
      if (bytes && bytes.length === first.length &&
          first.subarray(0, 6).every((byte, i) => byte === bytes[i])) {
        (result.extraPackets ??= []).push(bytes);
      }
    }
  }
  return result;
}

let wasmLoaded = false;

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
      wasmLoaded = true;
      self.postMessage({ type: "WARMUP_COMPLETE" });
    } catch (err) {
      self.postMessage({ type: "WARMUP_ERROR", error: String(err) });
    }
    return;
  }

  if (type === "SCAN" || !type) {
    try {
      const { grayscale, data, width, height, tryHarder, requestId } = e.data;
      const frame = [width, height, e.data.regionX ?? 0, e.data.regionY ?? 0].join(",");
      if (frame !== previousFrame) tracked = undefined;
      previousFrame = frame;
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
        const binaryData = qr?.bytes && normalPacket(qr.bytes) ? qr.bytes : undefined;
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
          if (qr?.bytes && normalPacket(qr.bytes)) {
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
        const result = await readLayers(imageData, geometry).catch(() => undefined);
        if (result && (!geometry.color || result.extraPackets?.length)) {
          tracked = { ...geometry, remaining: geometry.remaining - 1 };
          if (parsedRequestId !== undefined) result.requestId = parsedRequestId;
          self.postMessage(result);
          return;
        }
      }
      tracked = undefined;
      // Read barcodes using zxing-wasm
      const results = await readBarcodes(imageData, readerOptions);

      if (!wasmLoaded) {
        wasmLoaded = true;
        console.log("🔧 zxing-wasm loaded successfully");
      }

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

        const foundResult: ScanWorkerScanResultMessage = {
          type: "SCAN_RESULT",
          found: true,
          binaryData,
          location,
          data: qr.text,
          format: qr.format,
        };
        if (location && normalPacket(binaryData)) {
          const geometry = { location, version: Number(qr.version), remaining: 12, color: false };
          // Chroma failure leaves the normally decoded packet intact.
          if (!grayscale) await readLayers(imageData, geometry, foundResult).catch(() => undefined);
          tracked = { ...geometry, color: Boolean(foundResult.extraPackets?.length) };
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
