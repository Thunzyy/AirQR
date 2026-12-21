import { describe, expect, it } from "vitest";
import { classifyBands, needsBands, restoreFinders } from "@web/workers/bandColors";
import { livePalette } from "@web/workers/livePalette";
import { newLayerMeasurement } from "@web/workers/layerMeasurements";
import { sampleCameraColors } from "@web/workers/cameraChroma";
import { localGeometry } from "@web/workers/localGeometry";

describe("optical eight-color grids", () => {
  it("uses band calibration when the green patch approaches black", () => {
    const palette = livePalette(3);
    expect(needsBands(palette)).toBe(false);
    palette[6] = [16, 20, 13];
    expect(needsBands(palette)).toBe(true);
    expect(needsBands(livePalette(2))).toBe(false);
    expect(needsBands(livePalette(4))).toBe(false);
  });

  it("detects loss of green saturation even when ambient light raises the black level", () => {
    const palette = livePalette(3);
    palette[0] = [43, 46, 54];
    palette[7] = [222, 228, 198];
    palette[6] = [65, 126, 60];
    expect(needsBands(palette)).toBe(true);
    palette[6] = [73, 147, 64];
    expect(needsBands(palette)).toBe(true);
    palette[6] = [43, 153, 54];
    expect(needsBands(palette)).toBe(false);
  });

  it("distinguishes muted green from black across a brightness gradient without a reference packet", () => {
    const size = 113;
    const samples = new Float32Array(3 * size ** 2);
    const truth = new Uint8Array(size ** 2);
    const palette = [[42, 0, 0], [163, 63, 66], [68, -10, 89], [185, -83, -5],
      [71, 93, -5], [174, -4, -78], [78, -31, -30], [206, 0, 0]];
    for (let i = 0; i < truth.length; i++) {
      const row = Math.floor(i / size);
      const color = truth[i] = (i * 3 + row * 2) % 8;
      const [y, r, b] = palette[color];
      samples.set([y + row * 0.4, r + row * 0.13, b - row * 0.09], 3 * i);
    }
    const confidence = new Uint8Array(truth.length * 2);
    const planes = Array.from({ length: 3 }, newLayerMeasurement);
    expect(classifyBands(size, samples, planes, confidence)).toEqual(truth);
    expect(classifyBands(size, samples)).toEqual(truth);
    expect(confidence.every(v => v > 0)).toBe(true);
    expect(planes[1].tested).toBe(Math.ceil(truth.length / 16));
  });

  it("keeps warm white distinct from yellow even with a blue cast on dark cells", () => {
    const size = 113;
    const palette = [[71, 70, 79], [219, 101, 222], [49, 75, 199], [100, 233, 224],
      [175, 72, 76], [193, 185, 85], [88, 111, 87], [227, 223, 201]];
    const truth = Uint8Array.from({ length: size ** 2 }, (_, i) => (i * 3 + Math.floor(i / size)) % 8);
    const samples = new Float32Array(3 * truth.length);
    truth.forEach((color, i) => {
      const [r, g, b] = palette[color];
      samples.set([0.299 * r + 0.587 * g + 0.114 * b, r - g, b - g], i * 3);
    });
    expect(classifyBands(size, samples)).toEqual(truth);
  });

  it("separates dark magenta from black and green even when its luma falls below the band mean", () => {
    const n = 129;
    const palette = [[91, 86, 98], [217, 83, 222], [65, 84, 204], [72, 229, 230],
      [220, 69, 74], [231, 206, 35], [98, 165, 92], [228, 223, 219]];
    const truth = Uint8Array.from({ length: n * n }, (_, i) => (i * 3 + Math.floor(i / n)) % 8);
    const samples = new Float32Array(3 * truth.length);
    truth.forEach((v, i) => {
      const [r, g, b] = palette[v];
      const dim = v === 1 ? 25 * (i % n) / n : 0;
      samples.set([0.299 * r + 0.587 * g + 0.114 * b - dim, r - g, b - g], i * 3);
    });
    expect(classifyBands(n, samples)).toEqual(truth);
  });

  it("retains neutral whites in bands with an excess of magenta", () => {
    const n = 97;
    const order = [0, 1, 2, 1, 3, 4, 5, 6, 7];
    const palette = [[56, -2, 6], [146, 124, 134], [64, -57, 128], [182, -135, 2],
      [87, 118, 10], [163, 18, -96], [79, -23, -22], [224, 2, -14]];
    const truth = Uint8Array.from({ length: n * n }, (_, i) => order[i % order.length]);
    const samples = new Float32Array(3 * truth.length);
    truth.forEach((value, i) => samples.set(palette[value], i * 3));
    expect(classifyBands(n, samples)).toEqual(truth);
  });

  it("balances opposite exposure and green shifts within one horizontal band", () => {
    const n = 129;
    const swatches = [[55, 57, 63], [218, 94, 228], [10, 67, 195], [87, 222, 224],
      [169, 51, 61], [187, 169, 73], [66, 89, 67], [227, 225, 211]];
    const truth = Uint8Array.from({ length: n * n }, (_, i) => (i * 3 + Math.floor(i / n)) % 8);
    const samples = new Float32Array(3 * truth.length);
    truth.forEach((k, i) => {
      const [r, g, b] = swatches[k];
      const top = Math.max(0, 1 - 3 * Math.floor(i / n) / n);
      const side = top * Math.cos(Math.PI * (i % n) / n);
      samples.set([0.299 * r + 0.587 * g + 0.114 * b + 32 * side,
        r - g - 24 * side, b - g - 24 * side], 3 * i);
    });
    const original = samples.slice();
    const labels = classifyBands(n, samples);
    expect(labels).toEqual(truth);
    expect(samples).toEqual(original);
  });

  it("learns dark colors again across grid sizes, white balances and positions", () => {
    const palette = [[60, 0, 2], [157, 85, 88], [72, -28, 102], [184, -105, 0],
      [82, 102, -7], [176, 12, -95], [80, -23, -25], [218, 1, -8]];
    for (const [n, cast, gain, position] of [[73, 21, 0.9, 0], [129, -21, 1, 0.5], [165, 16, 0.72, 1]]) {
      let state = 27;
      const truth = Uint8Array.from({ length: n * n }, () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state >>> 29;
      });
      const samples = new Float32Array(3 * truth.length);
      truth.forEach((k, i) => {
        const [y, r, b] = palette[k];
        const row = Math.floor(i / n) / n;
        const tint = cast * (0.75 + 0.25 * Math.cos((row - position) * Math.PI * 2));
        samples.set([gain * y + 12, r * gain + tint, b * gain + tint], 3 * i);
      });
      const labels = classifyBands(n, samples);
      const wrong = labels.filter((k, i) => k !== truth[i]);
      expect(wrong.length / truth.length, `size ${n}, tint ${cast}`).toBeLessThan(0.001);
    }
  });

  it("corrects a bowed top edge without shifting the lower cells or a flat image", () => {
    const n = 97, pitch = 6, pad = 12, width = n * pitch + 2 * pad;
    const palette = [[43, 46, 54], [225, 110, 220], [5, 62, 220], [93, 244, 229],
      [198, 46, 43], [204, 210, 61], [73, 147, 64], [230, 230, 205]];
    let seed = 41;
    const truth = Uint8Array.from({ length: n * n }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed >>> 29;
    });
    const data = new Uint8ClampedArray(width * width * 4).fill(255);
    const image: ImageData = { data, width, height: width, colorSpace: "srgb" };
    const project = (x: number, y: number, point?: { x: number; y: number }) => {
      const px = pad + x * pitch, py = pad + y * pitch;
      if (point) { point.x = px; point.y = py; }
      return 4 * (Math.floor(py) * width + Math.floor(px));
    };
    const flat = localGeometry(image, n, project);
    const point = { x: 0, y: 0 };
    expect(flat(41.5, 1.5, point)).toBe(project(41.5, 1.5));
    for (let x = pad; x < width - pad; x++) {
      const bow = 3.6 * Math.sin(Math.PI * (x - pad) / (n * pitch));
      for (let y = pad - 5; y < width - pad; y++) {
        const shift = bow * Math.max(0, 1 - 2.5 * (y - pad) / (n * pitch));
        const row = Math.floor((y + 0.5 - pad + shift) / pitch);
        if (row >= 0) data.set(palette[truth[row * n + Math.floor((x - pad) / pitch)]], 4 * (y * width + x));
      }
    }
    const labels = sampleCameraColors(image, n, project, palette, 0.17, true);
    expect(labels).toBeDefined();
    const top = n * Math.ceil(n / 3);
    expect(labels!.slice(top)).toEqual(truth.slice(top));
    expect(labels!.slice(0, top).filter((k, i) => k !== truth[i]).length).toBeLessThan(top / 100);
  });

  it("restores only the three known finder patterns and separators", () => {
    const w = 137, pixels = new Uint32Array(w * w).fill(42);
    restoreFinders(pixels, w);
    for (const [x, y] of [[4, 4], [4, 126], [126, 4]]) {
      expect(pixels[y * w + x]).toBe(0xff000000);
      expect(pixels[(y + 1) * w + x + 1]).toBe(0xffffffff);
      expect(pixels[(y + 3) * w + x + 3]).toBe(0xff000000);
      expect(pixels[(y + 7) * w + x + 7]).toBe(0xffffffff);
    }
    expect(pixels.filter(v => v !== 42)).toHaveLength(3 * 81);
    expect(pixels[12 * w + 12]).toBe(42);
  });
});
