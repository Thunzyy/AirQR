import { markedFrame } from "../features/scanner/temporalQr";
import { livePalette, paletteStrip, STRIPE_HEIGHT } from "./livePalette";
import init, { LiveQr } from "../pkg/airqr_core";
import type { EncoderConfig } from "../types";

export type LiveRequest = { file: File; config: EncoderConfig; layers: number };
export type LiveReply = ImageData | { minFrames: number } | "capacity" | "failed";

function compose(source: LiveQr, layers: number): ImageData {
  const colors = livePalette(layers);
  const count = colors.length;
  const labels = source.next_layers(layers);
  const n = labels[0];
  const width = n + 8;
  const stripe = layers > 1 ? STRIPE_HEIGHT : 0;
  const image = new ImageData(width, width + stripe);
  image.data.fill(255);
  const pixels = new Uint32Array(image.data.buffer);
  const packed = new Uint32Array(count);
  const rgba = new Uint8Array(packed.buffer);
  colors.forEach((rgb, i) => rgba.set([...rgb, 255], i * 4));
  if (stripe) {
    const strip = paletteStrip(width, count);
    for (let i = 0; i < strip.length; i++) pixels[i] = packed[strip[i]];
  }
  let index = 1;
  for (let y = 0; y < n; y++) {
    const row = (y + 4 + stripe) * width + 4;
    for (let x = 0; x < n; x++) pixels[row + x] = packed[labels[index++]];
  }
  return image;
}

let source: LiveQr | undefined;
let layers = 1;
let sequence = 0;
let dense = false;
let fps = 0;
self.onmessage = async ({ data }: MessageEvent<LiveRequest | "next" | { fps: number }>) => {
  try {
    if (data !== "next" && "fps" in data) {
      fps = data.fps;
    } else if (data !== "next") {
      const { file, config } = data;
      layers = data.layers;
      sequence = 0;
      dense = layers === 1 && config.packetSize >= 2800;
      fps = config.fps;
      const [, bytes] = await Promise.all([init(), file.arrayBuffer()]);
      source = new LiveQr(file.name, new Uint8Array(bytes), config.packetSize,
                          config.ecc, config.compressionEnabled);
      self.postMessage({ minFrames: Math.ceil(source.source_symbols() / layers) });
    }
    if (!source) throw new Error("Missing session");
    const qr = compose(source, layers);
    const image = dense && fps >= 25 ? markedFrame(qr, sequence++) : qr;
    self.postMessage(image, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage(String(error).includes("reduce symbol size") ? "capacity" : "failed");
  }
};
