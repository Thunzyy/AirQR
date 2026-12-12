import { livePalette } from "./livePalette";
import type { ScanWorkerLocation } from "./scanWorkerMessages";

// Map unit-square QR coordinates into camera pixels, extending above the
// quiet zone to sample the reference strip. Reject clipped or degenerate views.
function sampler(image: ImageData, location: ScanWorkerLocation, n: number) {
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = location;
  const dx = a.x - b.x + c.x - d.x;
  const dy = a.y - b.y + c.y - d.y;
  const det = (b.x-c.x)*(d.y-c.y) - (d.x-c.x)*(b.y-c.y);
  if (Math.abs(det) < n * n) return null;
  const g = (dx*(d.y-c.y) - dy*(d.x-c.x)) / det;
  const h = (dy*(b.x-c.x) - dx*(b.y-c.y)) / det;
  return (x: number, y: number) => {
    const u = x/n, v = y/n;
    const w = 1 + g*u + h*v;
    const px = Math.floor((a.x + (b.x*(1+g)-a.x)*u + (d.x*(1+h)-a.x)*v) / w);
    const py = Math.floor((a.y + (b.y*(1+g)-a.y)*u + (d.y*(1+h)-a.y)*v) / w);
    return px >= 0 && py >= 0 && px < image.width && py < image.height
      ? 4 * (py * image.width + px) : -1;
  };
}

function distance(data: Uint8ClampedArray, index: number, rgb: number[]) {
  return (data[index]-rgb[0])**2 + (data[index+1]-rgb[1])**2 + (data[index+2]-rgb[2])**2;
}

function monochrome(image: ImageData, sample: (x: number, y: number) => number, n: number) {
  // The three finder patterns have a dark center and a light inner ring.
  // Require agreement across the image before using a global threshold.
  const luma = (index: number) => (image.data[index] * 77 +
    image.data[index + 1] * 150 + image.data[index + 2] * 29) / 256;
  let dark = 0, light = 255;
  for (const [x, y] of [[3.5, 3.5], [n - 3.5, 3.5], [3.5, n - 3.5]]) {
    const center = sample(x, y), ring = sample(x - 2, y);
    if (center < 0 || ring < 0) return;
    dark = Math.max(dark, luma(center));
    light = Math.min(light, luma(ring));
  }
  if (light - dark < 64) return;
  const threshold = (light + dark) / 2;
  const width = n + 8;
  const plane = new ImageData(width, width);
  const pixels = new Uint32Array(plane.data.buffer);
  pixels.fill(0xffffffff);
  for (let y = 0; y < n; y++) {
    const row = (y + 4) * width + 4;
    for (let x = 0; x < n; x++) {
      const index = sample(x + 0.5, y + 0.5);
      if (index < 0) return;
      if (luma(index) < threshold) pixels[row + x] = 0xff000000;
    }
  }
  return plane;
}

export function* qrPlanes(image: ImageData, location: ScanWorkerLocation, version: number, includeBase: boolean) {
  if (!Number.isInteger(version) || version < 1 || version > 40) return;
  const n = version * 4 + 17;
  const sample = sampler(image, location, n);
  if (!sample) return;

  // Match all 16 strip positions before doing any full-matrix work. A white
  // margin, a grayscale frame or a missing strip leaves normal decoding intact.
  const strip = Array.from({ length: 16 }, (_, i) => sample((i + 0.5) * (n + 8) / 16 - 4, -6));
  const layers = strip.includes(-1) ? undefined : [2, 3, 4].find(bits => {
    const expected = livePalette(bits);
    return strip.every((offset, i) =>
      distance(image.data, offset, expected[Math.floor(i * expected.length / 16)]) < 95 ** 2);
  });
  if (!layers) {
    if (includeBase) {
      const plane = monochrome(image, sample, n);
      if (plane) yield plane;
    }
    return;
  }
  const count = 1 << layers;
  const references = Array.from({ length: count }, (_, i) => {
    const index = sample((i + 0.5) * (n + 8) / count - 4, -6);
    return Array.from(image.data.slice(index, index + 3));
  });
  const labels = new Uint8Array(n*n);
  // Cache exact RGB matches only, scoped to this frame's calibration.
  const cache = new Uint32Array(4096);
  const rgba = image.data;
  for (let i = 0; i < labels.length; i++) {
    const index = sample(i % n + 0.5, Math.floor(i / n) + 0.5);
    if (index < 0) return;
    const rgb = (rgba[index] << 16) | (rgba[index + 1] << 8) | rgba[index + 2];
    const slot = ((rgb >>> 12) ^ rgb) & 4095;
    const entry = cache[slot];
    if (entry !== 0 && (entry >>> 8) === rgb) {
      labels[i] = (entry & 255) - 1;
      continue;
    }
    let best = Infinity;
    for (let k = 0; k < count; k++) {
      const cost = distance(image.data, index, references[k]);
      if (cost < best) {
        best = cost;
        labels[i] = k;
      }
    }
    cache[slot] = (rgb << 8) | (labels[i] + 1);
  }
  // These grids have already been rectified and classified. Pass one
  // binary pixel per module to ZXing in pure mode, with a quiet margin.
  const width = n + 8;
  const plane = new ImageData(width, width);
  const pixels = new Uint32Array(plane.data.buffer);
  pixels.fill(0xffffffff);
  for (let bit = includeBase ? 0 : 1; bit < layers; bit++) {
    for (let y = 0; y < n; y++) {
      const row = (y + 4) * width + 4;
      for (let x = 0; x < n; x++) {
        pixels[row + x] = labels[y * n + x] & (1 << bit) ? 0xffffffff : 0xff000000;
      }
    }
    yield plane;
  }
}
