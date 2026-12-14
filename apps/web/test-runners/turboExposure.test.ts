import { describe, expect, it, vi } from "vitest";
import { TurboExposure } from "../src/features/scanner/turboExposure";

function camera(ev = 0, iso?: number) {
  const applyConstraints = vi.fn().mockResolvedValue(undefined);
  const track = {
    readyState: "live", applyConstraints,
    getConstraints: () => ({ width: 1920, advanced: [{ torch: false, exposureCompensation: 0 }] }),
    getCapabilities: () => ({
      exposureMode: ["continuous", "manual"], iso: { min: 50, max: 800, step: 1 },
      exposureTime: { min: 1, max: 300, step: 0.1 }, frameRate: { min: 1, max: 30 }, exposureCompensation: { min: -2, max: 2, step: 0.166 } }),
    getSettings: () => ({ iso, exposureTime: 300, frameRate: 30, exposureCompensation: ev, exposureMode: "continuous" }),
  } as const;
  const controller = new TurboExposure();
  const header = Uint8Array.of(0, 16, 0, 0, 10, 240);
  function windowAt(now: number, count: number, marked = false) {
    for (let i = 0; i < count; i++) {
      const packet = Uint8Array.of(...header, 0, 0, 0, i);
      controller.record(packet);
      controller.record(packet);
      controller.record(Uint8Array.of(1, ...packet));
    }
    controller.update(track, header, now, marked);
  }
  windowAt(0, 0);
  return { applyConstraints, controller, windowAt, track };
}

describe("Turbo exposure", () => {
  it("tries a shorter exposure during a complete stall only with moving marks", async () => {
    const { applyConstraints, windowAt } = camera(0, 50);
    windowAt(1500, 0);
    await Promise.resolve();
    expect(applyConstraints).not.toHaveBeenCalled();
    windowAt(3000, 0, true);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledOnce());
    windowAt(12400, 0);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledTimes(2));
  });

  it("scores a marked QR over a longer interval and restores the camera on a sustained stall", async () => {
    const { applyConstraints, windowAt } = camera(0, 50);
    windowAt(1500, 25, true);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenLastCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureMode: "manual", exposureTime: 30, iso: 400 }],
    }));
    windowAt(3400, 3);
    windowAt(10900, 221);
    expect(applyConstraints).toHaveBeenCalledOnce();
    windowAt(19900, 0);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenLastCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureMode: "continuous", exposureCompensation: 0 }],
    }));
  });

  it("counts unique packets, tries a slight reduction and keeps it only after a gain", async () => {
    const { applyConstraints, windowAt } = camera();
    windowAt(1500, 24);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureCompensation: -0.5 }],
    }));
    windowAt(1850, 8);
    windowAt(3400, 30);
    windowAt(4900, 22);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
    windowAt(6400, 4);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenLastCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureCompensation: 0 }],
    }));
    windowAt(7900, 12);
    expect(applyConstraints).toHaveBeenCalledTimes(2);
  });

  it("rolls back a trial with no gain and restores on reset during a pending change", async () => {
    for (const reset of [true, false]) {
      const { applyConstraints, controller, windowAt } = camera();
      windowAt(1500, 20);
      if (reset) controller.stop();
      else windowAt(3400, 21);
      await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledTimes(2));
      expect(applyConstraints.mock.calls[1][0].advanced.at(-1)).toEqual({ exposureCompensation: 0 });
    }
  });

  it("leaves an existing correction, a static QR and a fast transfer alone", async () => {
    for (const [ev, packets] of [[-1, 21], [0, 1], [0, 38]]) {
      const { applyConstraints, windowAt } = camera(ev);
      windowAt(1500, packets);
      await Promise.resolve();
      expect(applyConstraints).not.toHaveBeenCalled();
    }
  });

  it("leaves a manual setting chosen during the baseline alone", async () => {
    const { applyConstraints, windowAt, track } = camera(0, 50);
    const settings = track.getSettings();
    vi.spyOn(track, "getSettings").mockReturnValue({ ...settings, exposureMode: "manual" });
    windowAt(1500, 20);
    await Promise.resolve();
    expect(applyConstraints).not.toHaveBeenCalled();
  });

  it("pairs a shorter exposure with ISO and restores continuous metering if slower", async () => {
    const { applyConstraints, windowAt } = camera(0, 50);
    windowAt(1500, 25);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureMode: "manual", exposureTime: 50, iso: 200 }],
    }));
    windowAt(3400, 23);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenLastCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureMode: "continuous", exposureCompensation: 0 }],
    }));
  });

  it("keeps the original EV trial when the required ISO is unavailable", async () => {
    const { applyConstraints, windowAt } = camera(0, 400);
    windowAt(1500, 25);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledWith({
      width: 1920, advanced: [{ torch: false }, { exposureCompensation: -0.5 }],
    }));
  });

  it("does not keep retrying a rejected camera constraint", async () => {
    const { applyConstraints, windowAt } = camera();
    applyConstraints.mockRejectedValueOnce(new Error("unsupported"));
    windowAt(1500, 20);
    await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledOnce());
    windowAt(3500, 20);
    await Promise.resolve();
    expect(applyConstraints).toHaveBeenCalledOnce();
  });
});
