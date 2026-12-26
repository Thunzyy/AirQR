// GIF Frame Decoder Worker - Parallel QR Detection
import { readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import { gridOptions, readLayers } from "./readQrLayers";
import { STRIPE_HEIGHT } from "./livePalette";
import type {
  GifDecoderWorkerRequest,
  GifDecoderWorkerResponse,
} from "./gifDecoderWorkerMessages";

const readerOptions: ReaderOptions = {
  formats: ["QRCode"],
  tryHarder: true,
  tryInvert: true,
  maxNumberOfSymbols: 1,
};

self.onmessage = async (e: MessageEvent<GifDecoderWorkerRequest>) => {
  const message = e.data;
  if (message.type !== "DECODE_FRAME") {
    return;
  }

  const { frameId, pixels, width, height } = message.payload;
  const startedAt = performance.now();

  try {
    const imageData = new ImageData(pixels, width, height);
    const edge = width - 4;
    // Our GIF grids are at one pixel per module with a four-module quiet
    // zone. Read the palette with the same sampler as the optical scanner.
    const color = height === width + STRIPE_HEIGHT ? await readLayers(imageData, {
      version: (width - 25) / 4,
      location: {
        topLeftCorner: { x: 4, y: 4 + STRIPE_HEIGHT },
        topRightCorner: { x: edge, y: 4 + STRIPE_HEIGHT },
        bottomLeftCorner: { x: 4, y: edge + STRIPE_HEIGHT },
        bottomRightCorner: { x: edge, y: edge + STRIPE_HEIGHT },
      },
    }).catch(() => undefined) : undefined;
    let binaryData = color?.binaryData;
    if (!binaryData) {
      const [grid] = width === height ? await readBarcodes(imageData, gridOptions) : [];
      const qr = grid ?? (await readBarcodes(imageData, readerOptions))[0];
      if (qr) binaryData = qr.bytes || new TextEncoder().encode(qr.text);
    }
    const decodeTimeMs = performance.now() - startedAt;

    if (binaryData) {
      self.postMessage({
        type: "DECODE_FRAME_RESULT",
        payload: {
          frameId,
          found: true,
          binaryData,
          extraPackets: color?.extraPackets,
          decodeTimeMs,
        },
      } satisfies GifDecoderWorkerResponse);
    } else {
      self.postMessage({
        type: "DECODE_FRAME_RESULT",
        payload: {
          frameId,
          found: false,
          decodeTimeMs,
        },
      } satisfies GifDecoderWorkerResponse);
    }
  } catch (err) {
    self.postMessage({
      type: "DECODE_FRAME_RESULT",
      payload: {
        frameId,
        found: false,
        error: String(err),
        decodeTimeMs: performance.now() - startedAt,
      },
    } satisfies GifDecoderWorkerResponse);
  }
};
