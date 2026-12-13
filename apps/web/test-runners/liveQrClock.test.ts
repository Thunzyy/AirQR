import { expect, it } from "vitest";
import { LiveQrClock } from "../src/features/liveQrClock";

it.each([60, 90, 120, 144])("paces fractional rates at %i Hz without accumulating drift", hz => {
  for (const fps of [15, 20, 24, 28.5, 29.5, 30, 35, 60]) {
    const clock = new LiveQrClock(fps);
    const ticks: number[] = [];
    for (let i = 0; i < hz * 10; i++) {
      const t = Math.round(i * 10000 / hz) / 10;
      if (clock.tick(t, true, false)) ticks.push(i);
    }
    expect(Math.abs(ticks.length - fps * 10)).toBeLessThanOrEqual(1);
    if (hz % fps === 0) {
      expect(ticks.every((t, i) => t === i * hz / fps)).toBe(true);
    }
  }
});

it("discards missed deadlines when paused or starved", () => {
  const clock = new LiveQrClock(20);
  expect(clock.tick(0, true, false)).toBe(true);
  expect(clock.tick(16.7, true, false)).toBe(false);
  expect(clock.tick(100, false, false)).toBe(false);
  expect(clock.tick(133, true, false)).toBe(true);
  expect(clock.tick(150, true, false)).toBe(false);
  expect(clock.tick(300, true, true)).toBe(false);
  expect(clock.tick(350, true, false)).toBe(true);
  expect(clock.tick(367, true, false)).toBe(false);
});
