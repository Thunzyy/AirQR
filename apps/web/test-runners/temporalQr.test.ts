import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { markedFrame, TemporalQr } from "../src/features/scanner/temporalQr";

const header = Uint8Array.of(0, 0, 1, 2, 11, 120);
const side = 213 * 3;
const location = {
  topLeftCorner: { x: 54, y: 54 }, topRightCorner: { x: 585, y: 54 },
  bottomLeftCorner: { x: 54, y: 585 }, bottomRightCorner: { x: 585, y: 585 },
};

beforeEach(() => {
  vi.stubGlobal("ImageData", class {
    data: Uint8ClampedArray;
    constructor(public width: number, public height: number) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

function sequence(split = 318, real = false) {
  let seed = 19;
  const symbols = Array.from({ length: 7 }, () => {
    const qr = new ImageData(185, 185);
    qr.data.fill(255);
    const pixels = new Uint32Array(qr.data.buffer);
    const data = new Uint8Array(2946);
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed >>> 24;
    }
    const modules = real ? QRCode.create([{ data, mode: "byte" }], {
      version: 40, errorCorrectionLevel: "L",
    }).modules : undefined;
    for (let y = 4; y < 181; ++y) {
      for (let x = 4; x < 181; ++x) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        if (modules ? modules.get(y - 4, x - 4) : seed >>> 31) pixels[y * 185 + x] = 0xff000000;
      }
    }
    return qr;
  });
  const marked = symbols.map(markedFrame);
  const frames = marked.slice(1).map((current, i) => {
    const frame = new Uint8Array(side * side);
    for (let y = 0; y < side; y++) {
      const w = y < split ? 0.18 : 0.82;
      for (let x = 0; x < side; x++) {
        const p = (Math.floor(y / 3) * 213 + Math.floor(x / 3)) * 4;
        frame[y * side + x] = Math.round(current.data[p] * w + marked[i].data[p] * (1 - w));
      }
    }
    return frame;
  });
  return { frames, target: symbols[3].data.filter((_, i) => i % 4 === 0) };
}

describe("rolling shutter recovery", () => {
  it("recovers every module of the central symbol across a phase wrap", () => {
    const { frames, target } = sequence();
    const decoder = new TemporalQr();
    const results = frames.map((f, i) => decoder.push(f, side, side, location, header, i * 33));
    expect(results.slice(0, 5)).toEqual(Array(5).fill(undefined));
    expect(results[5]?.length).toBe(185 * 185);
    expect(results[5]?.every((v, i) => v === target[i])).toBe(true);
  });

  it("decodes the correct payload when a mixed row has equally likely bits", () => {
    const { frames, target } = sequence(side / 2, true);
    const decoder = new TemporalQr();
    const grid = frames.map((f, i) => decoder.push(f, side, side, location, header, i * 33))[5]!;
    function read(source: Uint8Array | Uint8ClampedArray) {
      const width = 185 * 3;
      const rgba = new Uint8ClampedArray(width * width * 4).fill(255);
      for (let y = 0; y < width; y++) {
        for (let x = 0; x < width; x++) {
          const index = (y * width + x) * 4;
          rgba.fill(source[Math.floor(y / 3) * 185 + Math.floor(x / 3)], index, index + 3);
        }
      }
      return jsQR(rgba, width, width)?.binaryData;
    }
    const bytes = read(target);
    expect(bytes).toHaveLength(2946);
    expect(read(grid)).toEqual(bytes);
  });

  it("discards stale frames, a changed session, static marks and clipped margins", () => {
    const { frames } = sequence();
    const decoder = new TemporalQr();
    const push = (i: number, t: number, h = header) =>
      decoder.push(frames[i], side, side, location, h, t);
    for (let i = 0; i < 6; i++) expect(push(0, i * 33)).toBeUndefined();
    expect(decoder.active).toBe(false);
    expect(push(1, 300)).toBeUndefined();
    push(2, 333);
    expect(decoder.active).toBe(true);
    push(3, 366, header.slice());
    expect(decoder.active).toBe(false);
    expect(decoder.push(frames[0], side, side,
      { ...location, topLeftCorner: { x: 0, y: 54 } }, header, 399)).toBeUndefined();
    expect(decoder.push(new Uint8Array(side * side).fill(255), side, side, location, header, 432)).toBeUndefined();
    expect(decoder.active).toBe(false);
  });

  it("preserves the quiet zone and leaves smaller codes unchanged", () => {
    const small = new ImageData(181, 181);
    expect(markedFrame(small, 0)).toBe(small);
    const qr = new ImageData(185, 185);
    qr.data.fill(255);
    for (let phase = 0; phase < 4; phase++) {
      const image = markedFrame(qr, phase);
      for (let y = 14; y < 199; y++) {
        const start = 4 * (y * 213 + 14);
        expect(image.data.subarray(start, start + 185 * 4).every(v => v === 255)).toBe(true);
      }
    }
  });
});
