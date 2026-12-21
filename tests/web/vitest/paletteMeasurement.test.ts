import { describe, expect, it } from "vitest";
import { livePalette } from "@web/workers/livePalette";
import { calibrateStrip, timingAligned } from "@web/workers/livePlanes";
import { normalizeScanWorkerMessage, type Calibration } from "@web/workers/scanWorkerMessages";

function measure(colors: number[][], enabled = true, clipped = false) {
  const data = new Uint8ClampedArray(colors.flatMap(rgb => [...rgb, 255]));
  const diagnostic: Calibration = { status: "geometry" };
  const sample = (x: number, y: number) => {
    if (clipped && x < 6) return -1;
    if (y === -7 && x < 6) return 7 * 4; // top of black patch touches white
    return Math.floor((x + 4) * 8 / 149) * 4;
  };
  const refs = calibrateStrip({ data }, sample, 141, diagnostic, enabled);
  return { refs, diagnostic };
}

describe("eight-color calibration measurements", () => {
  const colors = livePalette(3);

  it("reports the exact medians used by the decoder and flags uneven patches", () => {
    const { refs, diagnostic } = measure(colors);
    expect(refs).toEqual(colors);
    expect(diagnostic.palette).toEqual({
      reason: "matched", rgb: colors.flat(), verticalDelta: [255, 0, 0, 0, 0, 0, 0, 0],
    });
  });

  it("calibrates for the current camera even when saturated channels exceed neutral levels", () => {
    const vivid = colors.map((rgb, i) => {
      if (i === 0) return [65, 60, 55];
      if (i === 7) return [207, 212, 217];
      return rgb.map(v => Math.max(0, Math.min(255, Math.round(1.25 * v - 32))));
    });
    const warm = colors.map(rgb => rgb.map((v, k) =>
      Math.round([35, 18, 8][k] + [205, 190, 180][k] * (v / 255) ** 0.8)));
    for (const profile of [vivid, warm, colors]) {
      const { refs, diagnostic } = measure(profile);
      expect(diagnostic).toMatchObject({ status: "matched", layers: 3 });
      // Validate in normalized space, classify pixels against the original camera RGB.
      expect(refs).toEqual(profile);
      expect(diagnostic.palette?.rgb).toEqual(profile.flat());
    }
  });

  it("ignores a narrow reflection through the center of each patch", () => {
    const data = new Uint8ClampedArray(colors.flatMap(rgb => [...rgb, 255]));
    const diagnostic: Calibration = { status: "geometry" };
    const sample = (x: number) => {
      const pos = (x + 4) * 8 / 149;
      return Math.abs(pos % 1 - 0.5) < 0.05 ? 7 * 4 : Math.floor(pos) * 4;
    };
    expect(calibrateStrip({ data }, sample, 141, diagnostic)).toEqual(colors);
    expect(diagnostic).toEqual({ status: "matched", layers: 3 });
  });

  it("distinguishes clipping, insufficient range, grayscale and wrong hues", () => {
    expect(measure(colors, true, true).diagnostic.palette?.reason).toBe("clipped");
    const flat = colors.map(() => [43, 43, 43]);
    expect(measure(flat).diagnostic.palette).toMatchObject({ reason: "contrast", rgb: flat.flat() });
    expect(measure(colors.map(([v]) => [v, v, v])).diagnostic.palette?.reason).toBe("chroma");
    const swapped = colors.map(([r, g, b]) => [b, g, r]);
    expect(measure(swapped).diagnostic.palette?.reason).toBe("error");
  });

  it("leaves normal scans and normalized results free of camera samples", () => {
    const { refs, diagnostic } = measure(colors, false);
    expect(refs).toEqual(colors);
    expect(diagnostic).toEqual({ status: "matched", layers: 3 });
    const result = normalizeScanWorkerMessage({
      type: "SCAN_RESULT", found: true, binaryData: new Uint8Array([1]),
      calibration: measure(colors).diagnostic,
    });
    expect(result).toMatchObject({ calibration: diagnostic });
    expect(result).not.toHaveProperty("calibration.palette");
  });
});

it("reuses aligned timing lines only when both axes still match the old projection", () => {
  const size = 129, width = size + 8;
  const data = new Uint8ClampedArray(width * width * 4);
  const image: ImageData = { data, width, height: width, colorSpace: "srgb" };
  const quad = (x: number, y: number) => ({
    topLeftCorner: { x, y }, topRightCorner: { x: x + size, y },
    bottomLeftCorner: { x, y: y + size }, bottomRightCorner: { x: x + size, y: y + size },
  });
  const put = (x: number, y: number, value: number) => {
    const start = 4 * (y * width + x);
    data.fill(value, start, start + 3);
  };
  for (let i = 8; i < size - 8; i++) {
    put(4 + i, 10, i % 2 ? 110 : 40);
    put(10, 4 + i, i % 2 ? 220 : 100);
  }
  expect(timingAligned(image, quad(4, 4), 28)).toBe(true);
  expect(timingAligned(image, quad(5, 4), 28)).toBe(false);
  expect(timingAligned(image, quad(4, 3), 28)).toBe(false);
  expect(timingAligned(image, quad(0, 0), 28)).toBe(false);
});

it("calibrates both the original and updated 16-color strips without changing their indices", () => {
  const dark = [[0, 0, 0], [50, 45, 165], [164, 16, 15], [13, 96, 13],
    [124, 11, 146], [76, 61, 11], [6, 80, 107], [114, 42, 14]];
  const original = Array.from({ length: 16 }, (_, i) =>
    i % 2 ? dark[(15 - i) >> 1].map(c => 255 - c) : dark[i >> 1]);
  for (const palette of [original, livePalette(4)]) {
    const colors = palette.map(rgb => rgb.map((v, k) =>
      Math.round([24, 35, 18][k] + [215, 190, 195][k] * v / 255)));
    const data = new Uint8ClampedArray(colors.flatMap(rgb => [...rgb, 255]));
    const diagnostic: Calibration = { status: "geometry" };
    const refs = calibrateStrip({ data }, x => 4 * Math.floor((x + 4) * 16 / 137), 129, diagnostic);
    expect(diagnostic).toMatchObject({ status: "matched", layers: 4 });
    expect(refs).toEqual(colors);
  }
});
