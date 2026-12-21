// Optical experiment only. A 177-module luminance QR carries a second,
// independent 81-module symbol in blue/yellow chroma. Its origin is inset
// by seven luminance modules. The normal AirQR packet format is unchanged.
const N = 177;
const M = 81;
const inset = Math.floor((N - 2 * M) / 2);
const colors = [[72, 60, 0], [255, 242, 80], [0, 25, 173], [180, 203, 255]];

export function tintGroups(frame, labels) {
  if (frame.width !== N + 8 || frame.height !== N + 8 ||
      labels[0] !== M || labels.length !== 1 + M * M) throw new RangeError("Unexpected QR dimensions");
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      const hue = 2 * labels[1 + x + M * y];
      for (let dy = 0; dy < 2; dy++) {
        const row = (inset + 4 + 2 * y + dy) * frame.width;
        for (let dx = 0; dx < 2; dx++) {
          const index = 4 * (row + inset + 4 + 2 * x + dx);
          const light = frame.data[index] > 127 ? 1 : 0;
          frame.data.set(colors[hue + light], index);
        }
      }
    }
  }
}

// Project the chroma module centers into a tightly packed I420 U plane.
// The output is enlarged for an independent, ordinary QR detector.
export function readGroups(u, width, height, location) {
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = location;
  const dx = a.x - b.x + c.x - d.x;
  const dy = a.y - b.y + c.y - d.y;
  const det = (b.x-c.x)*(d.y-c.y) - (d.x-c.x)*(b.y-c.y);
  if (Math.abs(det) < N*N || u.length !== width * height) return;
  const g = (dx*(d.y-c.y) - dy*(d.x-c.x)) / det;
  const h = (dy*(b.x-c.x) - dx*(b.y-c.y)) / det;
  const side = (M + 8) * 3;
  const gray = new Uint8Array(side * side).fill(255);
  for (let y = 0; y < M; y++) {
    const t = (inset + 2 * y + 1) / N;
    for (let x = 0; x < M; x++) {
      const s = (inset + 2 * x + 1) / N;
      const w = 2 * (1 + g * s + h * t);
      const px = Math.floor((a.x + (b.x*(1+g)-a.x)*s + (d.x*(1+h)-a.x)*t) / w);
      const py = Math.floor((a.y + (b.y*(1+g)-a.y)*s + (d.y*(1+h)-a.y)*t) / w);
      if (px < 0 || py < 0 || px >= width || py >= height) return;
      if (u[py * width + px] >= 128) continue;
      const index = 3 * ((y + 4) * side + x + 4);
      for (let i = 0; i < 3; i++) gray.fill(0, index + i * side, index + i * side + 3);
    }
  }
  return { grayscale: gray, width: side, height: side };
}
