import { zoneField } from "./zoneField";
import { measureAmbiguity, type LayerMeasurement } from "./layerMeasurements";
import { writeBitConfidence } from "./moduleColors";

// Green and black can collapse into the same cluster on the strip.
// Use the measured separation relative to the camera's neutral range.
export function needsBands(palette: number[][]) {
  if (palette.length !== 8) return false;
  const distance = (i: number) => Math.hypot(...palette[i].map((v, k) => v - palette[0][k]));
  // A lifted black level can keep the patch far from black while
  // desaturating its green. Check the purity of the patch independently.
  const [r, g, b] = palette[6];
  return distance(6) < 0.25 * distance(7) || Math.max(r, b) > 0.4 * g;
}

// Seed the eight palette indices by brightness and opposing hues. Red
// and blue are differences from green, centered on this band's mean.
function seed(light: number, red: number, blue: number) {
  if (light < 0) {
    if (red + blue < -36 && red < 0 && blue < 0) return 6;
    if (red > 24 && red > blue) return 4;
    return blue > 24 ? 2 : 0;
  }
  if (red + blue > 36 && red > 0 && blue > 0) return 1;
  if (red < -24 && red < blue) return 3;
  return blue < -24 ? 5 : 7;
}

// Estimate blur from adjacent brightness in the data area. Unrelated QR
// modules have little correlation, while optical blur couples both sides
// of each edge. Exclude the repeated finder patterns and small symbols.
function reduceBleed(n: number, samples: Float32Array) {
  if (n < 65) return samples;
  let mean = 0;
  for (let y = 8; y < n - 8; y++) {
    for (let x = 8; x < n - 8; x++) mean += samples[3 * (y * n + x)];
  }
  mean /= (n - 16) ** 2;
  let variance = 0, covariance = 0;
  const stride = 3 * n;
  for (let y = 8; y < n - 8; y++) {
    for (let x = 8; x < n - 8; x++) {
      const i = 3 * (y * n + x);
      const delta = samples[i] - mean;
      variance += delta * delta;
      covariance += delta * (samples[i + 3] + samples[i + stride] - 2 * mean);
    }
  }
  const correlation = variance ? covariance / (2 * variance) : 0;
  if (correlation < 0.08) return samples;
  const mix = Math.min(0.12, correlation / 2);
  const corrected = samples.slice();
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      for (let k = 0; k < 3; k++) {
        const i = 3 * (y * n + x) + k;
        const neighbors = samples[i - 3] + samples[i + 3] + samples[i - stride] + samples[i + stride];
        // Chroma was already sharpened in camera space.
        corrected[i] -= k ? mix / 3 * neighbors : mix * (neighbors - 4 * mean);
      }
    }
  }
  return corrected;
}

// Chroma can bleed even when brightness edges are sharp. Estimate how
// much of the residual color at a cell is explained by each adjacent
// cell. Use the first classification throughout, never a corrected neighbor.
function unmixChroma(n: number, raw: Float32Array, labels: Uint8Array) {
  const sums = new Float64Array(16);
  const counts = new Uint32Array(8);
  for (let i = 0; i < labels.length; i++) {
    const color = labels[i];
    counts[color]++;
    sums[2 * color] += raw[3 * i + 1];
    sums[2 * color + 1] += raw[3 * i + 2];
  }
  for (let i = 0; i < sums.length; i++) sums[i] /= counts[i >> 1] || 1;

  const offsets = [-1, 1, -n, n];
  const mix = new Float64Array(4), power = new Float64Array(4);
  for (let y = 8; y < n - 8; y++) {
    for (let i = y * n + 8; i < (y + 1) * n - 8; i++) {
      const r = raw[3 * i + 1] - sums[2 * labels[i]];
      const b = raw[3 * i + 2] - sums[2 * labels[i] + 1];
      for (let d = 0; d < 4; d++) {
        const j = 2 * labels[i + offsets[d]];
        mix[d] += r * sums[j] + b * sums[j + 1];
        power[d] += sums[j] ** 2 + sums[j + 1] ** 2;
      }
    }
  }
  // Reject weak correlations and keep some margin for misclassified cells.
  for (let d = 0; d < 4; d++) {
    const ratio = power[d] ? mix[d] / power[d] : 0;
    mix[d] = ratio > 0.06 ? Math.min(0.25, 0.8 * ratio) : 0;
  }
  if (!mix.some(Boolean)) return raw;
  const corrected = raw.slice();
  for (let y = 1; y < n - 1; y++) {
    for (let i = y * n + 1; i < (y + 1) * n - 1; i++) {
      for (let d = 0; d < 4; d++) {
        const j = 2 * labels[i + offsets[d]];
        corrected[3 * i + 1] -= mix[d] * sums[j];
        corrected[3 * i + 2] -= mix[d] * sums[j + 1];
      }
    }
  }
  return corrected;
}

// Estimate exposure in two dimensions before the horizontal color fit.
// Equal weight for dark and light modules keeps finder patterns and an
// uneven bit distribution from looking like a change of illumination.
function balanceZones(n: number, raw: Float32Array) {
  if (n < 65) return raw;
  const count = Math.round(n / 14), step = n / count;
  const light = new Float32Array(count * count);
  const tint = new Float32Array(count * count);
  light.fill(NaN);
  tint.fill(NaN);
  for (let row = 0; row < count; row++) {
    const top = Math.round(row * step), bottom = Math.round((row + 1) * step);
    for (let col = 0; col < count; col++) {
      const left = Math.round(col * step), right = Math.round((col + 1) * step);
      const cells = (right - left) * (bottom - top);
      let midpoint = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) midpoint += raw[3 * (y * n + x)];
      }
      midpoint /= cells;
      let dark = 0, bright = 0, lows = 0, neutral = 0, sum = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = 3 * (y * n + x);
          const value = raw[i];
          // Black and muted green both have similar red and blue values.
          // Their common shift relative to green estimates local tint.
          const r = raw[i + 1], b = raw[i + 2];
          if (value < midpoint && Math.abs(r - b) < 26 && Math.abs(r + b) < 130) {
            neutral++;
            sum += (r + b) / 2;
          }
          if (value < midpoint) { dark += value; lows++; }
          else bright += value;
        }
      }
      // Ignore sparse or flat zones lacking both halves of the palette.
      if (Math.min(lows, cells - lows) < cells / 5) continue;
      const low = dark / lows, high = bright / (cells - lows);
      if (high - low <= 32) continue;
      const i = row * count + col;
      light[i] = (low + high) / 2;
      if (neutral >= cells / 10) tint[i] = sum / neutral;
    }
  }

  function drift(values: Float32Array, limit: number) {
    const valid = values.filter(Number.isFinite).sort();
    if (valid.length < values.length / 2 || valid[valid.length - 1] - valid[0] < 12) return;
    const median = valid[Math.floor(valid.length / 2)];
    const shifts = values.map(v => Number.isFinite(v) ? v - median : 0);
    return zoneField(shifts, count, step, limit, true);
  }
  const exposure = drift(light, 48), cast = drift(tint, 32);
  if (!exposure && !cast) return raw;
  const adjusted = raw.slice();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = 3 * (y * n + x);
      if (exposure) adjusted[i] -= exposure(x + 0.5, y + 0.5);
      if (cast) {
        const shift = cast(x + 0.5, y + 0.5);
        adjusted[i + 1] -= shift;
        adjusted[i + 2] -= shift;
      }
    }
  }
  return adjusted;
}

export function classifyBands(n: number, raw: Float32Array, planes?: LayerMeasurement[],
                              bitConfidence?: Uint8Array) {
  const balanced = balanceZones(n, raw);
  const samples = reduceBleed(n, balanced);
  const lightWeight = samples === balanced ? 8 : 2;
  const labels = fitBands(n, samples, lightWeight, planes, bitConfidence);
  if (n < 65) return labels;
  const corrected = unmixChroma(n, samples, labels);
  if (corrected === samples) return labels;
  // Report only the final classification, once per sampled cell.
  if (planes) for (const plane of planes) plane.ambiguous = plane.tested = 0;
  return fitBands(n, corrected, lightWeight, planes, bitConfidence);
}

// In the dark half of an eight-color QR, red and blue occupy opposite
// ends of the R-B axis. Black and green share the middle. Estimate their
// split anew from the data cells, independent of the screen's white point.
function darkPair(samples: Float32Array, start: number, end: number, light: number, work: Float32Array, red: number, blue: number) {
  let count = 0;
  for (let i = 3 * start; i < 3 * end; i += 3) {
    const r = samples[i + 1], b = samples[i + 2];
    if (samples[i] < light && Math.min(r - red, b - blue) <= 48) work[count++] = r - b;
  }
  if (count < 64) return;
  const axis = work.subarray(0, count).sort();
  const middle = axis[count >> 1];
  const left = (axis[Math.floor(count * 0.1)] + middle) / 2;
  const right = (axis[Math.floor(count * 0.9)] + middle) / 2;
  if (left >= middle || right <= middle) return;

  // Combine brightness with green relative to red and blue. Require two
  // supported groups so a flat shadow cannot create a spurious split.
  let length = 0;
  for (let i = 3 * start; i < 3 * end; i += 3) {
    const r = samples[i + 1], b = samples[i + 2];
    if (samples[i] < light && Math.min(r - red, b - blue) <= 48 && r - b > left && r - b < right) {
      work[length++] = samples[i] - r - b;
    }
  }
  if (length < count / 4) return;
  const scores = work.subarray(0, length).sort();
  const low = scores[length >> 2], high = scores[(3 * length) >> 2];
  const spread = scores[Math.floor(0.9 * length)] - scores[Math.floor(0.1 * length)];
  if (high - low <= 0.6 * spread) return;
  return { left, right, split: (low + high) / 2 };
}

// Short horizontal bands let the centers follow brightness changes while
// retaining enough of each hue.
function fitBands(n: number, samples: Float32Array, lightWeight: number,
                  planes?: LayerMeasurement[], bitConfidence?: Uint8Array) {
  const labels = new Uint8Array(n * n);
  const bands = Math.max(1, Math.round(n / 14));
  const work = new Float32Array(n * Math.ceil(n / bands));
  const centers = new Float64Array(24);
  const sums = new Float64Array(24);
  const counts = new Uint32Array(8);
  const costs = Array<number>(8).fill(0);
  for (let band = 0; band < bands; band++) {
    const start = n * Math.round(band * n / bands);
    const end = n * Math.round((band + 1) * n / bands);
    let light = 0, red = 0, blue = 0;
    for (let i = 3 * start; i < 3 * end; i += 3) {
      light += samples[i];
      red += samples[i + 1];
      blue += samples[i + 2];
    }
    light /= end - start;
    red /= end - start;
    blue /= end - start;
    // A warm white can seed every white module as yellow, leaving no
    // white cluster for the following passes. Estimate the tint of the
    // light half separately from the dark red, blue and green modules.
    let brightRed = 0, brightBlue = 0, brightCount = 0;
    for (let i = 3 * start; i < 3 * end; i += 3) {
      if (samples[i] <= light) continue;
      brightRed += samples[i + 1];
      brightBlue += samples[i + 2];
      brightCount++;
    }
    brightRed = brightCount ? brightRed / brightCount : red;
    brightBlue = brightCount ? brightBlue / brightCount : blue;
    const pair = darkPair(samples, start, end, light, work, red, blue);
    for (let j = start; j < end; j++) {
      const i = 3 * j;
      const bright = samples[i] > light;
      const r = samples[i + 1], b = samples[i + 2];
      // A surplus of magenta can shift the mean enough to lose both
      // neutral centers. Use a tighter neutral range for dark samples
      // because muted green lies closer to black than yellow to white.
      if (Math.min(r - red, b - blue) > 48) {
        // Saturated magenta can be darker than the mean under a lifted black level.
        labels[j] = 1;
      } else if (pair && !bright && r - b > pair.left && r - b < pair.right) {
        labels[j] = samples[i] - r - b < pair.split ? 0 : 6;
      } else if (Math.max(Math.abs(r), Math.abs(b)) < (bright ? 24 : 12)) {
        labels[j] = bright ? 7 : 0;
      } else {
        labels[j] = seed(samples[i] - light, r - (bright ? brightRed : red), b - (bright ? brightBlue : blue));
      }
    }

    for (let pass = 0; pass < 4; pass++) {
      sums.fill(0);
      counts.fill(0);
      for (let j = start; j < end; j++) {
        const color = labels[j];
        counts[color]++;
        for (let k = 0; k < 3; k++) sums[3 * color + k] += samples[3 * j + k];
      }
      for (let i = 0; i < centers.length; i++) {
        const count = counts[Math.floor(i / 3)];
        if (count) centers[i] = sums[i] / count;
      }
      let changed = false;
      for (let j = start; j < end; j++) {
        const initial = labels[j];
        let best = Infinity;
        for (let k = 0; k < 8; k++) {
          const dy = samples[3 * j] - centers[3 * k];
          const dr = samples[3 * j + 1] - centers[3 * k + 1];
          const db = samples[3 * j + 2] - centers[3 * k + 2];
          // Luminance has higher spatial resolution. Both chroma axes
          // share green noise, so discount their common component.
          const cost = counts[k] ? lightWeight * dy * dy + dr * dr + db * db - 0.6 * dr * db : Infinity;
          costs[k] = cost;
          if (cost < best) {
            best = cost;
            labels[j] = k;
          }
        }
        if (initial !== labels[j]) changed = true;
        if (pass !== 3) continue;
        if (planes && (j & 15) === 0) measureAmbiguity(planes, costs, labels[j]);
        if (bitConfidence) writeBitConfidence(costs, labels[j], j, 2, bitConfidence);
      }
      // A stable assignment fixes every subsequent center and score.
      if (!changed && pass < 2) pass = 2;
    }
  }
  return labels;
}

// The verified primary QR fixes the geometry for every layer. Only the
// three invariant 7x7 finders and their white separators are known.
export function restoreFinders(pixels: Uint32Array, width: number) {
  const edge = width - 4 - 7;
  for (const [left, top] of [[4, 4], [4, edge], [edge, 4]]) {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const radius = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        pixels[(top + y) * width + left + x] = radius === 4 || radius === 2 ? 0xffffffff : 0xff000000;
      }
    }
  }
}
