import { needsBands, restoreFinders } from "./bandColors";
import { measureAmbiguity, measureGrid, newLayerMeasurement, type LayerMeasurement } from "./layerMeasurements";
import { chromaGain, sampleCameraColors } from "./cameraChroma";
import { livePalette } from "./livePalette";
import type { Calibration, PaletteMeasurement, ScanWorkerLocation } from "./scanWorkerMessages";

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
  return (x: number, y: number, point?: { x: number; y: number }) => {
    const u = x/n, v = y/n;
    const w = 1 + g*u + h*v;
    const sx = (a.x + (b.x*(1+g)-a.x)*u + (d.x*(1+h)-a.x)*v) / w;
    const sy = (a.y + (b.y*(1+g)-a.y)*u + (d.y*(1+h)-a.y)*v) / w;
    if (point) { point.x = sx; point.y = sy; }
    const px = Math.floor(sx), py = Math.floor(sy);
    return px >= 0 && py >= 0 && px < image.width && py < image.height
      ? stride * (py * image.width + px) : -1;
  };
}

// A readable strip alone cannot distinguish a torn exposure from motion.
// Check the alternating timing pattern in both axes at the old coordinates.
// Use local contrast so a change of exposure does not look like movement.
export function timingAligned(image: ImageData, location: ScanWorkerLocation, version: number) {
  const n = version * 4 + 17;
  const sample = sampler(image, location, n);
  if (!sample) return false;
  const { data } = image;
  const luma = (i: number) => (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
  for (const horizontal of [true, false]) {
    let aligned = 0, pairs = 0;
    for (let i = 8; i + 1 < n - 8; i += 2) {
      const dark = horizontal ? sample(i + 0.5, 6.5) : sample(6.5, i + 0.5);
      const light = horizontal ? sample(i + 1.5, 6.5) : sample(6.5, i + 1.5);
      if (dark < 0 || light < 0) return false;
      if (luma(light) - luma(dark) > 24) aligned++;
      pairs++;
    }
    if (aligned < 0.8 * pairs) return false;
  }
  return true;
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

function median(a: number, b: number, c: number) {
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

// Calibrate from the current frame before classifying any color modules.
// Three columns across the middle half of each patch reject narrow reflections.
export function calibrateStrip(image: Pick<ImageData, "data">, sample: (x: number, y: number) => number,
                               n: number, diagnostic: Calibration, measurePalette = false) {
  diagnostic.status = "clipped";
  const { data } = image;
  function sampleRow(x: number, y: number, offset: number) {
    const center = sample(x, y);
    if (center < 0) return;
    const left = sample(x - offset, y), right = sample(x + offset, y);
    if (left < 0 || right < 0) return [data[center], data[center + 1], data[center + 2]];
    return [0, 1, 2].map(k => median(data[left + k], data[center + k], data[right + k]));
  }

  for (const layers of [2,3,4]) {
    const count = 1 << layers;
    const refs: number[][] = [];
    const measurement: PaletteMeasurement | undefined = measurePalette && layers === 3
      ? { reason: "clipped", rgb: [], verticalDelta: [] } : undefined;
    if (measurement) diagnostic.palette = measurement;
    const patchWidth = (n + 8) / count;
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) * patchWidth - 4;
      const middle = sampleRow(x, -6, patchWidth / 4);
      if (!middle) break;
      const top = sampleRow(x, -7, patchWidth / 4);
      const bottom = sampleRow(x, -5, patchWidth / 4);
      if (measurement) {
        measurement.verticalDelta.push(top && bottom
          ? Math.max(...top.map((v, k) => Math.abs(v - bottom[k]))) : -1);
      }
      refs.push(top && bottom ? middle.map((v, k) => median(top[k], v, bottom[k])) : middle);
    }
    if (refs.length !== count) continue;
    diagnostic.status = "unmatched";
    const black = refs[0];
    const range = refs[count-1].map((v,k) => v - black[k]);
    if (measurement) measurement.rgb = refs.flat();
    if (range.some(v => v < 60)) {
      if (measurement) measurement.reason = "contrast";
      continue;
    }
    // Saturated channels can extend beyond the camera's black and white
    // patches. Bound only the validation score inputs, keeping the measured
    // RGB values for matching cells under this camera and illumination.
    const normalize = (v: number, k: number) =>
      Math.max(0, Math.min(255, (v - black[k]) * 255 / range[k]));
    const expected = livePalette(layers);
    let error = 0;
    let chroma = 0;
    for (let i = 0; i < count; i++) {
      const normalized = refs[i].map(normalize);
      chroma = Math.max(chroma, Math.max(...normalized)-Math.min(...normalized));
      for (let k = 0; k < 3; k++) error += (normalized[k] - expected[i][k]) ** 2;
    }
    if (chroma < 45) {
      if (measurement) measurement.reason = "chroma";
      continue;
    }
    if (error > count * 90 ** 2) {
      // A camera may boost chroma beyond the range of its neutral patches.
      // For black/yellow/blue/white, verify both opposing hues and the
      // luminance order instead of widening the error limit for all palettes.
      if (measurement) measurement.reason = "error";
      if (layers !== 2) continue;
      const yellow = refs[1].map(normalize);
      const blue = refs[2].map(normalize);
      if (Math.min(yellow[0], yellow[1]) - yellow[2] < 45 ||
          blue[2] - Math.max(blue[0], blue[1]) < 45 ||
          yellow[0] - blue[0] < 70 || yellow[1] - blue[1] < 70 ||
          blue[2] - yellow[2] < 35) continue;
    }
    if (measurement) measurement.reason = "matched";
    diagnostic.status = "matched";
    diagnostic.layers = layers;
    return refs;
  }
}

export function* qrPlanes(image: ImageData, location: ScanWorkerLocation, version: number,
                          includeBase: boolean, diagnostic: Calibration = {status:"geometry"}, measurePalette = false,
                          onGrid?: (labels: Uint8Array, path: number) => void,
                          combine?: (labels: Uint8Array, confidence: Uint8Array, layers: number) => Uint8Array) {
  if (!Number.isInteger(version) || version < 1 || version > 40) return;
  const n = version * 4 + 17;
  const sample = sampler(image, location, n);
  if (!sample) return;
  const references = calibrateStrip(image, sample, n, diagnostic, measurePalette);
  if (!references) {
    if (includeBase) {
      const plane = monochrome(index => (image.data[index] * 77 +
        image.data[index + 1] * 150 + image.data[index + 2] * 29) / 256, sample, n);
      if (plane) yield plane;
    }
    return;
  }
  diagnostic.modules = n;
  const count = references.length;
  const layers = Math.log2(count);
  // The GIF decoder passes an exact one-pixel grid. Only optical samples
  // can lose chroma detail between the reference strip and the data area.
  const gain = image.width === n + 8 ? 0 : chromaGain(image.data, n, sample, references);
  const planes = measurePalette ? Array.from({ length: layers }, newLayerMeasurement) : undefined;
  if (planes) diagnostic.grid = { size: n, gain, planes };
  // Sharp-looking frames can still have local distortion or a color cast
  // when the green swatch is nearly black. Keep exact GIF pixels untouched.
  const bands = needsBands(references);
  const optical = gain > 0.05 || (bands && n >= 65 && image.width !== n + 8);
  const confidence = combine && optical ? new Uint8Array(n * n * (layers - 1)) : undefined;
  let labels: Uint8Array | undefined = optical
    ? sampleCameraColors(image, n, sample, references, gain, bands, planes, confidence)
    : sampleDirectColors(image, n, sample, references, planes);
  if (!labels) return;
  if (planes) {
    measureGrid(planes[0], labels, n, 0);
    // On reacquisition the base QR was already read from the camera image.
    if (!includeBase) planes[0].outcome = "base";
  }
  // These grids have already been rectified and classified. Pass one
  // binary pixel per module to ZXing in pure mode, with a quiet margin.
  const width = n + 8;
  const plane = new ImageData(width, width);
  const pixels = new Uint32Array(plane.data.buffer);
  pixels.fill(0xffffffff);
  for (let bit = includeBase ? 0 : 1; bit < layers; bit++) {
    // When tracking, the caller has verified the primary QR by the time
    // iteration resumes here. Never combine frames before that point.
    if (bit === 1) {
      if (confidence && combine) labels = combine(labels, confidence, layers);
      onGrid?.(labels, !optical ? 0 : bands ? 1 : 2);
    }
    if (planes && bit > 0) measureGrid(planes[bit], labels, n, bit);
    for (let y = 0; y < n; y++) {
      const row = (y + 4) * width + 4;
      for (let x = 0; x < n; x++) {
        pixels[row + x] = labels[y * n + x] & (1 << bit) ? 0xffffffff : 0xff000000;
      }
    }
    if (bit > 0 && confidence) restoreFinders(pixels, width);
    yield plane;
  }
}

function sampleDirectColors(image: ImageData, n: number, sample: (x: number, y: number) => number,
                            references: number[][], planes?: LayerMeasurement[]) {
  const costs = planes ? Array.from({ length: references.length }, () => 0) : undefined;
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
    const probe = (i & 15) === 0 ? costs : undefined;
    if (!probe && entry !== 0 && (entry >>> 8) === rgb) {
      labels[i] = (entry & 255) - 1;
      continue;
    }
    let best = Infinity;
    for (let k = 0; k < references.length; k++) {
      const cost = distance(image.data, index, references[k]);
      if (probe) probe[k] = cost;
      if (cost < best) {
        best = cost;
        labels[i] = k;
      }
    }
    if (planes && probe) measureAmbiguity(planes, probe, labels[i]);
    cache[slot] = (rgb << 8) | (labels[i] + 1);
  }
  return labels;
}
