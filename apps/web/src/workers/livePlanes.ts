import { livePalette } from "./livePalette";
import type { Calibration, ScanWorkerLocation } from "./scanWorkerMessages";

// Map unit-square QR coordinates into camera pixels, extending above the
// quiet zone to sample the reference strip. Reject clipped or degenerate views.
function sampler(image: Pick<ImageData, "width" | "height">, location: ScanWorkerLocation, n: number, stride = 4) {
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
      ? stride * (py * image.width + px) : -1;
  };
}

function distance(data: Uint8ClampedArray, index: number, rgb: number[]) {
  return (data[index]-rgb[0])**2 + (data[index+1]-rgb[1])**2 + (data[index+2]-rgb[2])**2;
}

// A planar camera frame already contains the brightness of each pixel.
// Sample the module centers before allocating any full-resolution RGBA image.
export function lumaPlane(data: Uint8Array, width: number, height: number,
                          location: ScanWorkerLocation, version: number) {
  if (!Number.isInteger(version) || version < 1 || version > 40 || data.length !== width * height) return;
  const n = version * 4 + 17;
  const sample = sampler({ width, height }, location, n, 1);
  if (sample) return monochrome(index => data[index], sample, n);
}

function monochrome(luma: (index: number) => number, sample: (x: number, y: number) => number, n: number) {
  // The three finder patterns have a dark center and a light inner ring.
  // Require agreement across the image before using a global threshold.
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

// Sample each swatch at three heights so a reflection or a displaced
// edge does not invalidate the entire strip. Fit the camera's black level
// and per-channel gain before comparing against the transmitted palette.
function calibrate(image: ImageData, sample: (x: number, y: number) => number,
                   n: number, diagnostic: Calibration) {
  diagnostic.status = "clipped";
  const median = (a: number, b: number, c: number) =>
    Math.max(Math.min(a,b), Math.min(Math.max(a,b),c));
  for (const layers of [2,3,4]) {
    const count = 1 << layers;
    const refs: number[][] = [];
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) * (n + 8) / count - 4;
      const a = sample(x,-7), b = sample(x,-6), c = sample(x,-5);
      if (b < 0) break;
      refs.push([0,1,2].map(k => median(image.data[(a < 0 ? b : a)+k],
        image.data[b+k], image.data[(c < 0 ? b : c)+k])));
    }
    if (refs.length !== count) continue;
    diagnostic.status = "unmatched";
    const black = refs[0];
    const range = refs[count-1].map((v,k) => v - black[k]);
    if (range.some(v => v < 60)) continue;
    const expected = livePalette(layers);
    let error = 0;
    let chroma = 0;
    for (let i = 0; i < count; i++) {
      const normalized = refs[i].map((v,k) => (v-black[k])*255/range[k]);
      chroma = Math.max(chroma, Math.max(...normalized)-Math.min(...normalized));
      for (let k = 0; k < 3; k++) error += (normalized[k] - expected[i][k]) ** 2;
    }
    if (chroma < 45) continue;
    if (error > count * 90 ** 2) {
      // A camera may boost chroma beyond the range of its neutral patches.
      // For black/yellow/blue/white, verify both opposing hues and the
      // luminance order instead of widening the error limit for all palettes.
      if (layers !== 2) continue;
      const normalize = (v: number, k: number) => (v - black[k]) * 255 / range[k];
      const yellow = refs[1].map(normalize);
      const blue = refs[2].map(normalize);
      if (Math.min(yellow[0], yellow[1]) - yellow[2] < 45 ||
          blue[2] - Math.max(blue[0], blue[1]) < 45 ||
          yellow[0] - blue[0] < 70 || yellow[1] - blue[1] < 70 ||
          blue[2] - yellow[2] < 35) continue;
    }
    diagnostic.status = "matched";
    diagnostic.layers = layers;
    return refs;
  }
}

export function* qrPlanes(image: ImageData, location: ScanWorkerLocation, version: number,
                          includeBase: boolean, diagnostic: Calibration = {status:"geometry"}) {
  if (!Number.isInteger(version) || version < 1 || version > 40) return;
  const n = version * 4 + 17;
  const sample = sampler(image, location, n);
  if (!sample) return;
  const references = calibrate(image, sample, n, diagnostic);
  if (!references) {
    if (includeBase) {
      const plane = monochrome(index => (image.data[index] * 77 +
        image.data[index + 1] * 150 + image.data[index + 2] * 29) / 256, sample, n);
      if (plane) yield plane;
    }
    return;
  }
  const count = references.length;
  const layers = Math.log2(count);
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
