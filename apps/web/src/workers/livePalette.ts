// RGB equivalents of the laboratory BGR reference palette. The low bit
// carries a high-contrast QR even when the reader discards chroma.
const dark = [
  [0, 0, 0], [50, 45, 165], [164, 16, 15], [13, 96, 13],
  [124, 11, 146], [76, 61, 11], [6, 80, 107], [114, 42, 14],
];

export function livePalette(layers: number) {
  const count = 1 << layers;
  return Array.from({ length: count }, (_, i) =>
    i % 2 ? dark[(count - 1 - i) >> 1].map(c => 255 - c) : dark[i >> 1]
  );
}
