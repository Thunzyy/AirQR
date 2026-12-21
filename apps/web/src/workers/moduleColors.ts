import { measureAmbiguity, type LayerMeasurement } from "./layerMeasurements";

// Anchor rare colors to the strip. A well-separated match (best squared
// distance below 6% of the runner-up) keeps its first classification.
const stripWeight = 8;
const keepConfidence = 0.94;

// Estimate saturation from the spread of *all* chroma samples. Averaging
// only confident colors misses the ones already mistaken for black or white.
function localPalettes(n: number, labels: Uint8Array, samples: Float32Array,
                       confidence: Float32Array, centers: number[][]) {
  const tiles = Math.max(1, Math.round(n / 24));
  const axis = Uint8Array.from({ length: n }, (_, i) => Math.floor(i * tiles / n));
  const regions = Array.from({ length: tiles * tiles }, () => ({
    count: 0, red: 0, blue: 0, power: 0, uncertainty: 0,
    shift: new Float32Array(centers.length), weight: new Float32Array(centers.length),
  }));
  let total = 0, power = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Exclude the large neutral finders and timing lines.
      if (x === 6 || y === 6 || (x < 8 && (y < 8 || y >= n - 8)) || (y < 8 && x >= n - 8)) continue;
      const i = y * n + x, k = labels[i];
      const region = regions[axis[y] * tiles + axis[x]];
      const r = samples[3 * i + 1], b = samples[3 * i + 2];
      region.count++;
      region.uncertainty += 1 - confidence[i];
      region.red += r;
      region.blue += b;
      region.power += r * r + b * b;
      region.shift[k] += confidence[i] * (samples[3 * i] - centers[k][0]);
      region.weight[k] += confidence[i];
    }
  }
  for (const region of regions) {
    region.power = Math.max(0, region.power - (region.red ** 2 + region.blue ** 2) / region.count);
    power += region.power;
    total += region.count;
  }
  const palettes = regions.map(region => {
    // Scale the prototypes around the neutral axis instead of boosting
    // individual noisy pixels. Shrink sparse estimates towards the full QR.
    const ratio = power > 0 ? Math.sqrt(region.power * total / (region.count * power)) : 1;
    // Confidence weighting biases the fitted colors toward strongly
    // saturated samples. Relax the saturation requirement in noisy tiles.
    const attenuation = Math.min(0.12, 0.4 * region.uncertainty / region.count);
    const scale = Math.max(0.5, Math.min(1.2, ratio * (1 - attenuation)));
    return centers.map(([y, r, b], k) => {
      const neutral = centers[k & 1 ? centers.length - 1 : 0];
      return [
        y + region.shift[k] / (region.weight[k] + 16),
        neutral[1] + scale * (r - neutral[1]),
        neutral[2] + scale * (b - neutral[2]),
      ];
    });
  });
  return { axis, tiles, palettes };
}

// Estimate the appearance of small modules from the current frame. The wide
// calibration swatches do not experience the same optical mixing as the grid.
export function refineModuleColors(n: number, labels: Uint8Array, samples: Float32Array,
                                    confidence: Float32Array, refs: number[][], lightWeight: number,
                                    planes?: LayerMeasurement[], bitConfidence?: Uint8Array) {
  const size = labels.length;
  const counts = new Float64Array(refs.length);
  const centers = refs.map(ref => ref.map(v => v * stripWeight));
  counts.fill(stripWeight);
  for (let i = 0; i < size; i++) {
    const k = labels[i];
    const weight = confidence[i];
    counts[k] += weight;
    for (let c = 0; c < 3; c++) centers[k][c] += samples[3 * i + c] * weight;
  }
  for (let k = 0; k < centers.length; k++) {
    for (let c = 0; c < 3; c++) centers[k][c] /= counts[k];
  }

  // Data cells have no preferred neighbor color. Fit the residual chroma
  // against each neighbor independently: a camera can shift chroma relative
  // to brightness. Exclude the repeated black and white finder patterns.
  const offsets = [-1, 1, -n, n];
  const mix = new Float64Array(4);
  const energy = new Float64Array(4);
  // With sixteen colors, neighboring light modules can lift black into
  // a dark hue. Fit this separately from chroma since the camera samples
  // brightness at a different resolution. Center the fit on this exposure.
  const fitLight = refs.length === 16 && n >= 65;
  const lightMix = new Float64Array(4), lightEnergy = new Float64Array(4);
  const mid = (centers[0][0] + centers[centers.length - 1][0]) / 2;
  let lightNoise = 0, colorNoise = 0;
  for (let y = 8; y < n - 8; y++) {
    for (let i = y * n + 8; i < (y + 1) * n - 8; i++) {
      const center = centers[labels[i]];
      const red = samples[3 * i + 1] - center[1];
      const blue = samples[3 * i + 2] - center[2];
      lightNoise += confidence[i] * (samples[3 * i] - center[0]) ** 2;
      colorNoise += confidence[i] * (red * red + blue * blue);
      for (let d = 0; d < 4; d++) {
        const j = i + offsets[d];
        const neighbor = centers[labels[j]];
        const weight = confidence[i] * confidence[j];
        if (fitLight) {
          const delta = neighbor[0] - mid;
          lightMix[d] += weight * delta * (samples[3 * i] - center[0]);
          lightEnergy[d] += weight * delta * delta;
        }
        energy[d] += weight * (neighbor[1] ** 2 + neighbor[2] ** 2);
        mix[d] += weight * (neighbor[1] * red + neighbor[2] * blue);
      }
    }
  }
  // Compensate for weak neighbors being downweighted twice, once in the
  // fit and again at subtraction. Cap the result. Slightly negative values
  // compensate for overshoot from the camera sharpening step.
  for (let d = 0; d < 4; d++) {
    lightMix[d] = lightEnergy[d] ? Math.max(-0.08, Math.min(0.18, 1.3 * lightMix[d] / lightEnergy[d])) : 0;
    mix[d] = energy[d] ? Math.min(0.25, Math.max(-0.08, 1.4 * mix[d] / energy[d])) : 0;
  }
  // Trust brightness more when it varies less within a color cluster.
  const weightY = Math.max(lightWeight, Math.min(8, colorNoise / (2 * lightNoise + 1)));
  // Write into a separate grid so scan order never feeds a correction
  // into the next estimate. Leave the border and confident labels intact.
  const { axis, tiles, palettes } = localPalettes(n, labels, samples, confidence, centers);
  const corrected = labels.slice();
  const bits = Math.log2(refs.length) - 1;
  const costs = planes || bitConfidence ? Array.from({ length: refs.length }, () => 0) : undefined;
  for (let i = 0; i < size; i++) {
    const probe = planes && (i & 15) === 0 ? costs : undefined;
    const adjust = confidence[i] <= keepConfidence &&
      i >= n && i < size - n && i % n !== 0 && i % n !== n - 1;
    if (!adjust && !probe && !bitConfidence) continue;
    let light = samples[3 * i];
    let red = samples[3 * i + 1], blue = samples[3 * i + 2];
    if (adjust) {
      for (let d = 0; d < 4; d++) {
        const j = i + offsets[d];
        const neighbor = centers[labels[j]];
        if (fitLight) light -= lightMix[d] * confidence[j] * (neighbor[0] - mid);
        red -= mix[d] * confidence[j] * neighbor[1];
        blue -= mix[d] * confidence[j] * neighbor[2];
      }
    }
    const palette = adjust ? palettes[axis[Math.floor(i / n)] * tiles + axis[i % n]] : refs;
    const weight = adjust ? weightY : lightWeight;
    let best = Infinity, winner = labels[i];
    for (let k = 0; k < palette.length; k++) {
      const ref = palette[k];
      const cost = weight * (light - ref[0]) ** 2 + (red - ref[1]) ** 2 + (blue - ref[2]) ** 2;
      if (costs) costs[k] = cost;
      if (cost < best) {
        best = cost;
        winner = k;
      }
    }
    if (adjust) corrected[i] = winner;
    if (planes && probe) measureAmbiguity(planes, probe, winner);
    if (bitConfidence && costs) writeBitConfidence(costs, winner, i, bits, bitConfidence);
  }
  return corrected;
}

function margin(best: number, alternative: number) {
  return Number.isFinite(alternative)
    ? Math.round(255 * (alternative - best) / (alternative + best + 1)) : 0;
}

// Adjacent palette indices differ only by the primary bit. Fusion votes on
// the other bits, so each pair shares one minimum across all color planes.
export function writeBitConfidence(costs: number[], winner: number, index: number,
                                   bits: number, output: Uint8Array) {
  const best = costs[winner], offset = index * bits;
  const a = Math.min(costs[0], costs[1]), b = Math.min(costs[2], costs[3]);
  if (bits === 1) {
    output[offset] = margin(best, winner & 2 ? a : b);
    return;
  }
  const c = Math.min(costs[4], costs[5]), d = Math.min(costs[6], costs[7]);
  let flip2 = winner & 2 ? Math.min(a, c) : Math.min(b, d);
  let flip4 = winner & 4 ? Math.min(a, b) : Math.min(c, d);
  if (bits === 3) {
    const e = Math.min(costs[8], costs[9]), f = Math.min(costs[10], costs[11]);
    const g = Math.min(costs[12], costs[13]), h = Math.min(costs[14], costs[15]);
    flip2 = winner & 2 ? Math.min(flip2, e, g) : Math.min(flip2, f, h);
    flip4 = winner & 4 ? Math.min(flip4, e, f) : Math.min(flip4, g, h);
    output[offset + 2] = margin(best, winner & 8 ? Math.min(a, b, c, d) : Math.min(e, f, g, h));
  }
  output[offset] = margin(best, flip2);
  output[offset + 1] = margin(best, flip4);
}
