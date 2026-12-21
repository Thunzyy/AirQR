import { describe, expect, it, vi } from "vitest";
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

describe("color camera sampling", () => {
  function reading(modules = 57) {
    return { ...packet(260, 500), calibration: { status: "matched" as const, layers: 3, modules } };
  }

  it("searches the full camera immediately when a moving color QR or its strip leaves the crop", () => {
    for (const lost of [
      { type: "SCAN_RESULT" as const, found: false },
      { ...packet(32, 4), calibration: { status: "clipped" as const } },
    ]) {
      const tracker = new ScanRegion();
      tracker.begin(720, 1280, 0);
      tracker.accept(reading());
      expect(tracker.begin(720, 1280, 0)).toBeDefined();
      tracker.accept(lost);
      expect(tracker.begin(720, 1280, 0)).toBeUndefined();
      expect(tracker.accept({ ...reading(), ...packet(100, 800) })).toEqual(packet(100, 800).location);
      expect(tracker.begin(720, 1280, 0)).toMatchObject({ x: 68, y: 768 });
      expect(tracker.monoHeader).toBeUndefined();
    }
  });

  function camera() {
    const applyConstraints = vi.fn<MediaStreamTrack["applyConstraints"]>().mockResolvedValue(undefined);
    const constraints = { width: { ideal: 1280 }, height: { ideal: 720 },
      frameRate: { ideal: 30 }, deviceId: { exact: "rear" }, advanced: [{ exposureMode: "auto" }] };
    const track = { readyState: "live", getConstraints: () => constraints, applyConstraints } as unknown as MediaStreamTrack;
    return { track, applyConstraints, constraints };
  }

  it("requests real detail once after three incomplete reads, retaining camera controls", async () => {
    const tracker = new ScanRegion();
    const { track, constraints, applyConstraints } = camera();
    tracker.begin(720, 1280, 0);
    for (let i = 0; i < 2; i++) {
      tracker.accept(reading());
      await tracker.improveColorCapture(track);
    }
    expect(applyConstraints).not.toHaveBeenCalled();
    tracker.accept(reading());
    await tracker.improveColorCapture(track);
    expect(applyConstraints).toHaveBeenCalledWith({
      ...constraints, width: { ideal: 1920 }, height: { ideal: 1080 },
    });
    expect(tracker.begin(1080, 1920, 0)).toBeUndefined();
    for (let i = 0; i < 4; i++) tracker.accept(reading());
    await tracker.improveColorCapture(track);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
  });

  it("keeps the existing resolution for sharp, monochrome and successful transfers", async () => {
    const tracker = new ScanRegion();
    const { track, applyConstraints } = camera();
    tracker.begin(720, 1280, 0);
    for (const msg of [packet(260, 500), reading(41), { ...reading(), extraPackets: [new Uint8Array(), new Uint8Array()] }]) {
      for (let i = 0; i < 4; i++) {
        tracker.accept(msg);
        await tracker.improveColorCapture(track);
      }
    }
    expect(applyConstraints).not.toHaveBeenCalled();
  });

  it("keeps a color GIF in RGBA and continues after the camera declines the request", async () => {
    const tracker = new ScanRegion();
    const { track, applyConstraints } = camera();
    applyConstraints.mockRejectedValue(new Error("unsupported"));
    const binaryData = new Uint8Array(435);
    binaryData.set([2]);
    binaryData.set([1, 144], 25);
    tracker.begin(720, 1280, 0);
    tracker.accept({ ...reading(), binaryData });
    const region = tracker.begin(720, 1280, 0);
    expect(region).toMatchObject({ w: 264, h: 264 });
    for (let i = 0; i < 4; i++) {
      tracker.accept({ ...reading(), ...packet(32, 32), binaryData });
      await tracker.improveColorCapture(track);
    }
    expect(applyConstraints).toHaveBeenCalledTimes(1);
    expect(tracker.monoHeader).toBeUndefined();
    expect(tracker.begin(720, 1280, 0)).toBe(region);
  });
});
