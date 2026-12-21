/** Build one display image from QR matrices in qrcode's row-major order
 * (one means black). Chroma batches can be held for several luma frames. */
const uvPalette = [
  [0,94,0], [125,255,110], [0,65,161], [121,242,255],
  [142,25,0], [255,200,100], [128,0,142], [255,157,255],
];
const uPalette = [[72,60,0], [255,242,80], [0,25,173], [180,203,255]];

export function composeOpticalFrame(y, u, v, strength = 0.68) {
  if (y.length !== 177 ** 2 || (u && u.length !== 81 ** 2) ||
      (v && (!u || v.length !== 81 ** 2)) || !(strength >= 0 && strength <= 1)) {
    throw new RangeError("Invalid optical frame");
  }
  const colors = (v ? uvPalette : uPalette).map((rgb, i) =>
    rgb.map(value => Math.round(value * strength + (i % 2 ? 255 * (1 - strength) : 0))));
  const palette = [[0,0,0], [255,255,255], ...colors];
  const width = 185;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let row = 0; row < 177; row++) {
    for (let x = 0; x < 177; x++) {
      let color = y[row * 177 + x] ? 0 : 1;
      if (u && x >= 7 && x < 169 && row >= 7 && row < 169) {
        const j = ((row - 7) >> 1) * 81 + ((x - 7) >> 1);
        color += 2 + (!u[j] ? 2 : 0) + (v && !v[j] ? 4 : 0);
      }
      data.set(palette[color], 4 * ((row + 4) * width + x + 4));
    }
  }
  return { data, width, height: width };
}
