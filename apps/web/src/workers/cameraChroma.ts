import { localGeometry } from "./localGeometry";
import { classifyBands } from "./bandColors";
import { refineModuleColors } from "./moduleColors";
import type { LayerMeasurement } from "./layerMeasurements";

// A camera can deliver full-resolution brightness but only one chroma sample
// per 2x2 pixels. The wide reference swatches retain their saturation while
// small QR modules pick up color from their neighbors.
type Point = { x: number; y: number };
type Project = (x: number, y: number, point?: Point) => number;

function chromaPower(r: number, g: number, b: number) {
  return (r - g) ** 2 + (b - g) ** 2;
}

export function chromaGain(data: Uint8ClampedArray, n: number, project: Project, palette: number[][]) {
  const reference = palette.reduce((sum, [r, g, b]) => sum + chromaPower(r, g, b), 0) / palette.length;
  let power = 0, count = 0;
  // Sample the data area, skipping the large black and white finder patterns.
  for (let y = 8; y < n - 8; y += 4) {
    for (let x = 8; x < n - 8; x += 4) {
      const i = project(x + 0.5, y + 0.5);
      if (i < 0) continue;
      power += chromaPower(data[i], data[i + 1], data[i + 2]);
      count++;
    }
  }
  if (!count || !reference) return 0;
  const ratio = Math.sqrt(power / (count * reference));
  // Leave sharp grids alone and bound noise amplification on distant codes.
  return Math.min(0.55, Math.max(0, 0.95 - ratio));
}

function luma(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function sampleCameraColors(image: ImageData, n: number, project: Project,
                                   palette: number[][], gain: number, fitBands: boolean,
                                   planes?: LayerMeasurement[],
                                   bitConfidence?: Uint8Array) {
  const samples = new Float32Array(n * n * 3);
  const confidence = new Float32Array(n * n);
  const { data, width, height } = image;
  const stride = 4 * width;
  const refs = palette.map(([r, g, b]) => [luma(r, g, b), r - g, b - g]);
  // Trust brightness more as the camera loses chroma contrast.
  const lightWeight = Math.max(1, 4 * gain);
  const labels = new Uint8Array(n * n);
  const point = { x: 0, y: 0 };
  project(0, 0, point);
  const originX = point.x, originY = point.y;
  project(n, 0, point);
  const topLength = Math.hypot(point.x - originX, point.y - originY);
  const rotated = Math.abs(point.y - originY) > Math.abs(point.x - originX);

  project(0, n, point);
  const pitch = (topLength + Math.hypot(point.x - originX, point.y - originY)) / (2 * n);

  // ZXing returns integer corners. Estimate the local subpixel offset from
  // brightness transitions across predicted module boundaries, in small tiles.
  const brightness = (i: number) => data[i] + 2 * data[i + 1] + data[i + 2];
  // With weak green, the strongest edges are biased toward just a few
  // color pairs. Limit their influence on the estimated module center.
  const edgeScale = fitBands ? 0.6 : 1.7;
  const tile = 18;
  function edgeOffset(left: number, top: number, horizontal: boolean) {
    const step = horizontal ? 4 : stride;
    const acrossColumns = horizontal !== rotated;
    let offset = 0, weight = 0;
    for (let y = top + 1; y < Math.min(n, top + tile); y += 2) {
      for (let x = left + 1; x < Math.min(n, left + tile); x += 2) {
        const i = acrossColumns ? project(x, y + 0.5, point) : project(x + 0.5, y, point);
        if (i < 0 || point.x < 1 || point.y < 1 || point.x >= width - 1 || point.y >= height - 1) continue;
        const center = brightness(i);
        const before = Math.abs(center - brightness(i - step));
        const after = Math.abs(center - brightness(i + step));
        // Ignore weak edges (less than 75 levels on the 0–255 scale).
        if (before + after < 4 * 75) continue;
        const coord = horizontal ? point.x : point.y;
        offset += after - (coord - Math.floor(coord)) * (before + after);
        weight += before + after;
      }
    }
    // Compensate for the softened gradient, but never move over one pixel.
    return weight ? Math.max(-1, Math.min(1, edgeScale * offset / weight)) : 0;
  }

  // Interpolate at the projected center, then restore detail at the spacing
  // of the camera's chroma samples. Keep brightness unsharpened.
  function channel(i: number, fx: number, fy: number) {
    const top = data[i] * (1 - fx) + data[i + 4] * fx;
    const bottom = data[i + stride] * (1 - fx) + data[i + stride + 4] * fx;
    return top * (1 - fy) + bottom * fy;
  }
  // A 2x2 chroma camera has fewer than two samples across a module
  // below four pixels. Sharpen only when the measured color loss also
  // confirms blur. A strong filter on a larger QR distorts close hues.
  const undersampling = Math.min(1, Math.max(0, 3 * (4 - pitch)));
  const detailGain = refs.length === 16
    ? Math.min(0.8, gain + 4 * undersampling * Math.max(0, gain - 0.4))
    : gain;
  function sharpen(i: number, fx: number, fy: number) {
    const center = channel(i, fx, fy);
    return center + detailGain * (4 * center - channel(i - 8, fx, fy) - channel(i + 8, fx, fy)
      - channel(i - 2 * stride, fx, fy) - channel(i + 2 * stride, fx, fy));
  }

  // Subsampled color may be displaced from brightness by a camera pixel.
  // Find the offset with the strongest chroma at module centers. Neutral
  // finders and the strip do not describe the transitions inside the grid.
  function chromaOffset() {
    if (n < 65) return { x: 0, y: 0 };
    const energy = new Float64Array(5);
    const shifts = [0, -4, 4, -stride, stride];
    for (let y = 8; y < n - 8; y += 3) {
      for (let x = 8; x < n - 8; x += 3) {
        if (center(x + 0.5, y + 0.5, point) < 0) continue;
        const px = point.x - 0.5, py = point.y - 0.5;
        const ix = Math.floor(px), iy = Math.floor(py);
        if (ix < 1 || iy < 1 || ix + 2 >= width || iy + 2 >= height) continue;
        const fx = px - ix, fy = py - iy;
        for (let k = 0; k < shifts.length; k++) {
          const i = iy * stride + ix * 4 + shifts[k];
          energy[k] += chromaPower(channel(i, fx, fy), channel(i + 1, fx, fy), channel(i + 2, fx, fy));
        }
      }
    }
    const best = (before: number, after: number) =>
      Math.max(before, after) > 1.04 * energy[0] ? Math.sign(after - before) : 0;
    return { x: best(energy[1], energy[2]), y: best(energy[3], energy[4]) };
  }
  const align = n >= 65 ? localGeometry(image, n, project) : undefined;
  const center = align ?? project;
  const shift = chromaOffset();
  for (let top = 0; top < n; top += tile) {
    for (let left = 0; left < n; left += tile) {
      const dx = align ? 0 : edgeOffset(left, top, true);
      const dy = align ? 0 : edgeOffset(left, top, false);
      for (let y = top; y < Math.min(n, top + tile); y++) {
        for (let x = left; x < Math.min(n, left + tile); x++) {
          if (center(x + 0.5, y + 0.5, point) < 0) return;
          const px = point.x + dx - 0.5, py = point.y + dy - 0.5;
          const ix = Math.floor(px), iy = Math.floor(py);
          if (ix < 2 || iy < 2 || ix + 3 >= width || iy + 3 >= height) return;
          const i = iy * stride + ix * 4;
          const fx = px - ix, fy = py - iy;
          const light = luma(channel(i, fx, fy), channel(i + 1, fx, fy), channel(i + 2, fx, fy));
          const cx = ix + shift.x, cy = iy + shift.y;
          const color = cx >= 2 && cy >= 2 && cx + 3 < width && cy + 3 < height
            ? cy * stride + cx * 4 : i;
          const green = sharpen(color + 1, fx, fy);
          const red = sharpen(color, fx, fy) - green;
          const blue = sharpen(color + 2, fx, fy) - green;
          const index = y * n + x;
          samples[3 * index] = light;
          samples[3 * index + 1] = red;
          samples[3 * index + 2] = blue;
          if (fitBands) continue;
          let best = Infinity, second = Infinity;
          for (let k = 0; k < refs.length; k++) {
            const ref = refs[k];
            const cost = lightWeight * (light - ref[0]) ** 2 + (red - ref[1]) ** 2 + (blue - ref[2]) ** 2;
            if (cost < best) {
              second = best;
              best = cost;
              labels[index] = k;
            } else if (cost < second) second = cost;
          }
          confidence[index] = second > 0 ? 1 - best / second : 0;
        }
      }
    }
  }
  if (fitBands) return classifyBands(n, samples, planes, bitConfidence);
  return refineModuleColors(n, labels, samples, confidence, refs, lightWeight, planes, bitConfidence);
}

// When red, blue and magenta are all common, the usual green-heavy
// grayscale conversion can turn a bright magenta module almost black.
// Use the RGB sum for localization only. Keep the original frame for color.
export function localizationImage(image: ImageData) {
  const { data, width, height } = image;
  let red = 0, blue = 0, magenta = 0, yellow = 0, cyan = 0;
  let darkSum = 0, lightSum = 0, yellowSum = 0, cyanSum = 0;
  const brightness = (i: number) => data[i] + data[i + 1] + data[i + 2];
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      const i = 4 * (y * width + x);
      const r = data[i] - data[i + 1], b = data[i + 2] - data[i + 1];
      if (r > 36 && b > 36) {
        magenta++;
        lightSum += brightness(i);
      } else if (r > 36 && r > b + 36) {
        red++;
        darkSum += brightness(i);
      } else if (b > 36 && b > r + 36) {
        blue++;
        darkSum += brightness(i);
      } else if (b < -36 && r - b > 36 && Math.abs(r) < -b / 2) {
        yellow++;
        yellowSum += brightness(i);
      } else if (r < -36 && b - r > 36 && Math.abs(b) < -r / 2) {
        cyan++;
        cyanSum += brightness(i);
      }
    }
  }
  if (Math.min(red, blue, magenta) < width * height / (64 * 300)) return image;

  // Red and blue carry dark bits, magenta carries a light bit. Anchor
  // the stretch to this exposure so dim screens retain both bit values.
  const dark = darkSum / (red + blue);
  const light = lightSum / magenta;
  const contrast = light - dark;
  if (contrast < 60) return image;
  // Dim images benefit from sharper edges. In bright light the same
  // filter clips detail and makes adjacent cells look like a single cell.
  const dim = Math.max(0, Math.min(1, (384 - light) / 128));
  // The lightest and darkest chromatic samples separate cleanly on a
  // sharp display. Only compensate for bleed when that gap narrows.
  const bleed = Math.max(0, Math.min(1, (320 - contrast) / 64));
  // Dim screens lose the weakest light modules to dark neighbors. Move the
  // threshold toward the dark cluster only for underexposed frames.
  let midpoint = dark + (0.5 - 0.1 * dim + 0.15 * bleed * (1 - dim)) * contrast;
  // The weakest light color varies with the camera's white balance. Keep
  // it above the threshold when a substantial cluster is visible.
  for (const [count, sum] of [[yellow, yellowSum], [cyan, cyanSum]]) {
    if (count < magenta / 4) continue;
    const gap = sum / count - dark;
    if (gap > 0.4 * contrast) midpoint = Math.min(midpoint, dark + 0.65 * gap);
  }
  const scale = Math.min(1.5, 320 / midpoint);
  const mono = new ImageData(width, height);
  const pixels = new Uint32Array(mono.data.buffer);
  const stride = 4 * width;
  // Restore softened edges before clipping the contrast stretch. Keep
  // a one-pixel white border so the filter never crosses a scan line.
  pixels.fill(0xffffffff);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * stride + 4 * x;
      const sum = brightness(i);
      const detail = dim && 4 * sum - brightness(i - 4) - brightness(i + 4)
        - brightness(i - stride) - brightness(i + stride);
      const value = Math.min(255, Math.max(0, Math.round((sum + 0.45 * dim * detail - midpoint) * scale + 128)));
      pixels[i / 4] = 0xff000000 | value * 0x010101;
    }
  }
  return mono;
}
