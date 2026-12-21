import { describe, expect, it } from "vitest";
import { compareGrid } from "@web/workers/gridComparison";
import { gridReport } from "@web/workers/gridReport";

const size = 21;
const packet = Uint8Array.of(0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 42);
const other = packet.slice();
other[10] ^= 1;
const labels = new Uint8Array(size ** 2).fill(5);
const frames = [{ packet: other, labels: new Uint8Array(size ** 2) }, { packet, labels }];
const reference = { size, layers: 3, frames };

describe("comparison with the original color GIF", () => {
  it("uses the entire primary packet even on repeats and out-of-order scans", () => {
    for (const index of [1, 0, 1, 1]) {
      const frame = frames[index];
      const result = compareGrid(reference, frame.packet.slice(), frame.labels, size, 3);
      expect(result).toMatchObject({ frame: index, errors: [0, 0, 0] });
      expect(result?.confusion.reduce((a, b) => a + b)).toBe(size ** 2);
    }
  });

  it("counts direction, site and color for each flipped bit before QR error correction", () => {
    const actual = labels.slice();
    actual[0] ^= 2;
    actual[size ** 2 - 1] ^= 5;
    const result = compareGrid(reference, packet, actual, size, 3);
    expect(result?.errors).toEqual([1, 1, 1]);
    expect(result?.toDark).toEqual([1, 0, 1]);
    expect(result?.regions.flatMap((v, i) => v ? [i] : [])).toEqual([8, 9, 26]);
    expect(result?.confusion[5 * 8 + 7]).toBe(1);
    expect(result?.confusion[5 * 8]).toBe(1);
    expect(result?.confusion[5 * 8 + 5]).toBe(size ** 2 - 2);
    expect(actual[0]).toBe(7);
    expect(labels[0]).toBe(5);
  });

  it("rejects foreign, ambiguous or incompatible grids instead of counting them as errors", () => {
    const foreign = packet.slice();
    foreign[10] = 18;
    expect(compareGrid(reference, foreign, labels, size, 3)).toBeNull();
    expect(compareGrid({ ...reference, frames: [...frames, frames[1]] }, packet, labels, size, 3)).toBeNull();
    expect(compareGrid(reference, packet, labels, size, 2)).toBeNull();
    expect(compareGrid(reference, packet, labels, size + 4, 3)).toBeNull();
    expect(compareGrid(reference, packet, labels.slice(1), size, 3)).toBeNull();
    expect(compareGrid(reference, packet, labels.slice().fill(8), size, 3)).toBeNull();
  });

  it("counts failed color reconstructions and isolates the effect of fusion and cropping", () => {
    const single = labels.slice();
    single[0] ^= 2;
    single.fill(1, 21, 26);
    const fused = single.slice();
    fused[0] = labels[0];
    const sample = { packet, size, labels, path: 1, view: 0, rgb: Array(24).fill(100) };
    const report = gridReport([
      sample,
      { ...sample, single, labels: fused, view: 3 },
      { ...sample, packet: packet.slice(1) },
    ], reference, 2);
    expect(report).toMatchObject({
      sampled: 3, compared: 2, distinct: 1, source: 2, fused: 1,
      before: [0, 1, 5], after: [0, 0, 5], errors: [0, 0, 5], toDark: [0, 0, 5],
      belowOnePercent: [2, 2, 1], paths: [0, 2, 0], swatches: Array(24).fill(200),
      views: [1, 0, 0, 1], viewErrors: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5],
    });
    expect(report.regions[18]).toBe(5);
    expect(report.confusion[5 * 8 + 1]).toBe(5);
    expect(report.confusion.reduce((a, b) => a + b)).toBe(2 * size ** 2);
    expect(JSON.stringify(report)).not.toMatch(/packet|labels|single|filename|data/);
  });

  it("distinguishes a missing or ambiguous reference from a perfect match", () => {
    const sample = { packet, size, labels, path: 0, view: 0, rgb: Array(24).fill(0) };
    const ambiguous = { ...reference, frames: [...frames, frames[1]] };
    for (const ref of [undefined, ambiguous]) {
      expect(gridReport([sample], ref, 1)).toMatchObject({
        sampled: 1, compared: 0, distinct: 0, source: 0, modules: 0, belowOnePercent: [0, 0, 0],
      });
    }
  });
});
