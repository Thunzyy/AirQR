import { describe, expect, it } from "vitest";
import { ScanRegion } from "@web/features/scanner/scanRegion";

function packet(x: number, y: number) {
  const binaryData = new Uint8Array(410);
  binaryData.set([0, 0, 3, 0, 1, 144]);
  return {
    type: "SCAN_RESULT" as const, found: true, binaryData,
    location: {
      topLeftCorner: { x, y },
      topRightCorner: { x: x + 200, y },
      bottomRightCorner: { x: x + 200, y: y + 200 },
      bottomLeftCorner: { x, y: y + 200 },
    },
  };
}

describe("ScanRegion", () => {
  it("keeps a detected color transfer in RGBA until reset, even after a missed strip", () => {
    const tracker = new ScanRegion();
    tracker.begin(1280, 720, 1);
    tracker.accept(packet(400, 200));
    const header = tracker.monoHeader;
    expect(header).toEqual(packet(400, 200).binaryData.slice(0, 6));
    tracker.accept(packet(32, 32));
    expect(tracker.monoHeader).toBe(header);
    tracker.accept({ ...packet(32, 32), calibration: { status: "matched", layers: 2 } });
    tracker.accept(packet(32, 32));
    expect(tracker.monoHeader).toBeUndefined();
    tracker.begin(1280, 720, 2);
    tracker.accept(packet(400, 200));
    expect(tracker.monoHeader).toBeDefined();
    expect(tracker.monoHeader).not.toBe(header);
  });

  it("preserves strips, reuses the crop for jitter and restores overlay coordinates", () => {
    const tracker = new ScanRegion();
    expect(tracker.begin(1280, 720, 1)).toBeUndefined();
    tracker.accept(packet(400, 200));
    const first = tracker.begin(1280, 720, 1);
    expect(first).toEqual({ x: 368, y: 168, w: 264, h: 264 });
    expect(tracker.accept(packet(33, 31))).toEqual(packet(401, 199).location);
    expect(tracker.begin(1280, 720, 1)).toBe(first);
    tracker.accept(packet(55, 32));
    expect(tracker.begin(1280, 720, 1)?.x).toBe(390);
  });

  it("recovers after three misses and forgets the crop on reset or rotation", () => {
    const tracker = new ScanRegion();
    tracker.begin(1280, 720, 1);
    tracker.accept(packet(0, 0));
    for (let i = 0; i < 3; i++) {
      expect(tracker.begin(1280, 720, 1)).toEqual({ x: 0, y: 0, w: 232, h: 232 });
      tracker.accept({ type: "SCAN_RESULT", found: false });
    }
    expect(tracker.begin(1280, 720, 1)).toBeUndefined();
    tracker.accept(packet(100, 100));
    expect(tracker.begin(1280, 720, 2)).toBeUndefined();
    tracker.accept(packet(100, 100));
    expect(tracker.begin(720, 1280, 2)).toBeUndefined();
  });

  it("ignores invalid geometry, unrelated codes and negligible savings", () => {
    const tracker = new ScanRegion();
    tracker.begin(1280, 720, 1);
    const other = packet(100, 100);
    other.binaryData[0] = 1;
    for (const result of [other, packet(-1, 10), packet(50, NaN), packet(1250, 70)]) {
      tracker.accept(result);
      expect(tracker.begin(1280, 720, 1)).toBeUndefined();
    }
    tracker.begin(240, 240, 1);
    tracker.accept(packet(20, 20));
    expect(tracker.begin(240, 240, 1)).toBeUndefined();
  });
});
