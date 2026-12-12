import { livePalette } from "./livePalette";
import init, { LiveQr } from "../pkg/airqr_core";
import type { EncoderConfig } from "../types";

export type LiveRequest = { file: File; config: EncoderConfig; layers: number };
export type LiveReply = ImageData | "capacity" | "failed";

function compose(source: LiveQr, layers: number): ImageData {
  const colors = livePalette(layers);
  const count = colors.length;
  const planes = Array.from({ length: layers }, () => source.next_matrix());
  const n = planes[0][0];
  const width = n + 8;
  const stripe = layers > 1 ? 4 : 0;
  const image = new ImageData(width, width + stripe);
  image.data.fill(255);
  function paint(x: number, y: number, color: number) {
    image.data.set(colors[color], (y * width + x) * 4);
  }
  for (let y = 0; y < stripe; y++) {
    for (let x = 0; x < width; x++) paint(x, y, Math.floor(x * count / width));
  }
  for (let i = 0; i < n * n; i++) {
    let label = 0;
    for (let bit = 0; bit < layers; bit++) {
      if (planes[bit][i + 1]) label |= 1 << bit;
    }
    paint(i % n + 4, Math.floor(i / n) + 4 + stripe, label);
  }
  return image;
}

let source: LiveQr | undefined;
let layers = 1;
self.onmessage = async ({ data }: MessageEvent<LiveRequest | "next">) => {
  try {
    if (data !== "next") {
      const { file, config } = data;
      layers = data.layers;
      const [, bytes] = await Promise.all([init(), file.arrayBuffer()]);
      source = new LiveQr(file.name, new Uint8Array(bytes), config.packetSize,
                          config.ecc, config.compressionEnabled);
    }
    if (!source) throw new Error("Missing session");
    const image = compose(source, layers);
    self.postMessage(image, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage(String(error).includes("reduce symbol size") ? "capacity" : "failed");
  }
};
