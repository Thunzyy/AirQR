import { describe, expect, it } from "vitest";
import { refineModuleColors, writeBitConfidence } from "@web/workers/moduleColors";
import { newLayerMeasurement } from "@web/workers/layerMeasurements";

const n = 49;
const center = 24 * n + 24;
const colors = [[120, -100, 0], [120, 100, 0]];

function mixedGrid(offset: number) {
  // Independent directions, with a fixed seed so every run sees the same grid.
  const labels = new Uint8Array(n * n);
  let seed = 42;
  for (let i = 0; i < labels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    labels[i] = seed >>> 31;
  }
  labels[0] = 1;
  labels[center] = 1;
  labels[center + offset] = 1;
  const confidence = new Float32Array(labels.length).fill(1);
  const samples = new Float32Array(3 * labels.length);
  for (let i = 0; i < labels.length; i++) {
    const next = labels[i + offset] ?? labels[i];
    samples.set([120, colors[labels[i]][1] + colors[next][1] * 0.2, 0], i * 3);
  }
  samples[3 * center + 1] = 6;
  confidence[center] = 0.1;
  return { labels, confidence, samples };
}

describe("optical module classification", () => {
  it.each([-1, 1, -n, n])("subtracts leakage from a reliable neighbor at offset %i", offset => {
    const { labels, samples, confidence } = mixedGrid(offset);
    const corrected = refineModuleColors(n, labels, samples, confidence, colors, 1);
    expect(corrected[center]).toBe(0);
    expect(labels[center]).toBe(1);
    confidence[center + offset] = 0;
    expect(refineModuleColors(n, labels, samples, confidence, colors, 1)[center]).toBe(1);
  });

  it("preserves confident cells and borders, with identical labels in statistics mode", () => {
    const { labels, samples, confidence } = mixedGrid(1);
    confidence[center] = 1;
    confidence[0] = 0;
    samples[1] = -100;
    const planes = [newLayerMeasurement()];
    const measured = refineModuleColors(n, labels, samples, confidence, colors, 1, planes);
    expect(measured).toEqual(labels);
    expect(planes[0].tested).toBe(Math.ceil(labels.length / 16));
    expect(measured).toEqual(refineModuleColors(n, labels, samples, confidence, colors, 1));
  });
});

it("recovers a locally desaturated color without tinting neutral modules elsewhere", () => {
  const size = 81;
  const refs = [[40, 0, 0], [185, 100, 100], [65, -100, -100], [210, 0, 0]];
  const labels = new Uint8Array(size ** 2);
  const confidence = new Float32Array(labels.length);
  const samples = new Float32Array(labels.length * 3);
  const truth = new Uint8Array(labels.length);
  let seed = 66;
  for (let i = 0; i < labels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const k = truth[i] = seed >>> 30;
    const dim = Math.abs(i % size - 40) <= 13 && Math.abs(Math.floor(i / size) - 40) <= 13;
    const scale = dim ? 0.44 : 1;
    const [y, r, b] = refs[k];
    samples.set([y + (dim ? 8 : 0), r * scale, b * scale], 3 * i);
    labels[i] = dim ? (k & 1) * 3 : k;
    confidence[i] = dim && (k === 1 || k === 2) ? 0.18 : 1;
  }
  const corrected = refineModuleColors(size, labels, samples, confidence, refs, 1);
  for (let y = 33; y < 48; y++) {
    expect(corrected.slice(y * size + 33, y * size + 48)).toEqual(truth.slice(y * size + 33, y * size + 48));
  }
  expect(corrected.slice(0, 20 * size)).toEqual(truth.slice(0, 20 * size));
});

it.each([1, 2, 3])("matches exhaustive confidence for every winner with %i color bits", bits => {
  const count = 2 << bits;
  for (let winner = 0; winner < count; winner++) {
    for (let nearest = 0; nearest < count; nearest++) {
      const costs = Array.from({ length: count }, (_, k) =>
        k === winner ? 3 : k === nearest ? 4 : (k + winner) % 3 ? 17 + k : Infinity);
      const output = new Uint8Array(3 * bits).fill(42);
      const expected = output.slice();
      for (let b = 0; b < bits; b++) {
        const alt = Math.min(...costs.filter((_, k) => (k ^ winner) & (2 << b)));
        expected[bits + b] = Number.isFinite(alt) ? Math.round(255 * (alt - 3) / (alt + 4)) : 0;
      }
      writeBitConfidence(costs, winner, 1, bits, output);
      expect(output).toEqual(expected);
    }
  }
});

it.each([1, -81])("compensates directional brightness bleed in a 16-color grid at offset %i", offset => {
  const size = 81, target = 40 * size + 40;
  const refs = Array.from({ length: 16 }, (_, k) => [
    k & 1 ? 230 : 30, (k >> 1) * 20, (k >> 1) * 12,
  ]);
  // Two dark hues have similar chroma. The bright neighbor makes the
  // darker one look closer to the other, even though its hue is intact.
  refs[2] = [50, 3, 0];
  refs[15] = [230, 0, 0];
  const labels = new Uint8Array(size * size);
  const confidence = new Float32Array(labels.length).fill(1);
  const samples = new Float32Array(3 * labels.length);
  let seed = 41;
  for (let i = 0; i < labels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    labels[i] = seed >>> 28;
  }
  labels[target] = 0;
  labels[target + offset] = 15;
  for (let i = 0; i < labels.length; i++) {
    const [light, r, b] = refs[labels[i]];
    const leak = 0.13 * (refs[labels[i + offset] ?? 0][0] - 130);
    samples.set([light + leak, r, b], 3 * i);
  }
  labels[target] = 2;
  confidence[target] = 0.2;
  expect(refineModuleColors(size, labels, samples, confidence, refs, 1)[target]).toBe(0);
  confidence[target + offset] = 0;
  expect(refineModuleColors(size, labels, samples, confidence, refs, 1)[target]).toBe(2);
});
