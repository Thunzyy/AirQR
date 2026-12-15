import { qrPlanes } from "./livePlanes";
import readerUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import type { Calibration, ScanWorkerLocation, ScanWorkerScanResultMessage } from "./scanWorkerMessages";
import { qrHeaderLength, sameQrHeader } from "./qrHeader";

prepareZXingModule({ overrides: { locateFile: () => readerUrl } });

export const gridOptions: ReaderOptions = {
  formats: ["QRCode"], maxNumberOfSymbols: 1, isPure: true,
  binarizer: "FixedThreshold", tryInvert: false, tryRotate: false,
  tryDownscale: false, tryHarder: false,
};

export async function readLayers(image: ImageData, geometry: { location: ScanWorkerLocation; version: number }, base?: ScanWorkerScanResultMessage) {
  const calibration: Calibration = {status:"geometry"};
  if (base) base.calibration = calibration;
  let result = base;
  for (const plane of qrPlanes(image, geometry.location, geometry.version, !base, calibration)) {
    const [layer] = await readBarcodes(plane, gridOptions);
    const bytes = layer?.bytes;
    if (!result) {
      if (!bytes || !qrHeaderLength(bytes)) return;
      result = {
        type: "SCAN_RESULT", found: true, location: geometry.location,
        calibration, binaryData: bytes, data: layer.text, format: layer.format,
      };
    } else {
      const first = result.binaryData!;
      if (bytes && sameQrHeader(first, bytes)) {
        (result.extraPackets ??= []).push(bytes);
      }
    }
  }
  return result;
}
