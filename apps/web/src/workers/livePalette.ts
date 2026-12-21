import type { EncoderConfig } from "../types";

export function qrLayers(config: Pick<EncoderConfig, "liveColor" | "liveLayers">) {
  if (!config.liveColor) return 1;
  return config.liveLayers === 2 || config.liveLayers === 4 ? config.liveLayers : 3;
}

export const STRIPE_HEIGHT = 4;

export function paletteStrip(width: number, count: number) {
  const strip = new Uint8Array(width * STRIPE_HEIGHT);
  for (let x = 0; x < width; x++) strip[x] = Math.floor(x * count / width);
  for (let y = 1; y < STRIPE_HEIGHT; y++) strip.copyWithin(y * width, 0, width);
  return strip;
}

// Complementary pairs keep the two brightness groups balanced. The low bit
// carries a high-contrast QR even when the reader discards chroma.
const dark = [
  [0, 0, 0], [50, 45, 165], [185, 0, 20], [8, 105, 6],
  [124, 11, 146], [93, 78, 0], [0, 89, 123], [115, 41, 0],
];

export function livePalette(layers: number) {
  // Keep the low bit readable with both weighted luma and RGB averaging.
  // Separate green from black and magenta from white on camera.
  if (layers === 3) return [
    [0, 0, 0], [255, 96, 255], [35, 43, 199], [47, 239, 239],
    [208, 16, 16], [221, 205, 18], [0, 132, 0], [255, 255, 255],
  ];
  const count = 1 << layers;
  return Array.from({ length: count }, (_, i) =>
    i % 2 ? dark[(count - 1 - i) >> 1].map(c => 255 - c) : dark[i >> 1]
  );
}
