import { expect, it } from "vitest";
import { LiveQrClock } from "../src/features/liveQrClock";

it("applies live rate changes without waiting for an old deadline or resuming a pause", () => {
  const clock = new LiveQrClock(1);
  expect(clock.tick(0, true, false)).toBe(true);
  clock.setFps(20);
  expect(clock.tick(20, true, false)).toBe(true);
  expect(clock.tick(40, true, false)).toBe(false);
  expect(clock.tick(70, true, false)).toBe(true);
  clock.setFps(5);
  expect(clock.tick(80, true, true)).toBe(false);
  expect(clock.tick(100, true, false)).toBe(true);
  expect(clock.tick(180, true, false)).toBe(false);
  expect(clock.tick(300, true, false)).toBe(true);
});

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

it("shows the first ready frame without timing samples, including after a pause", () => {
  const clock = new LiveQrClock(30);
  expect(clock.tick(13, false, false)).toBe(false);
  expect(clock.tick(18, true, false)).toBe(true);
  expect(clock.tick(19, true, true)).toBe(false);
  expect(clock.tick(20, true, false)).toBe(true);
});

it.each([59.94, 119.88])("holds the same refresh count at %f Hz for a long transfer", hz => {
  const clock = new LiveQrClock(30);
  const frames: number[] = [];
  for (let i = 0; i < hz * 100; ++i) {
    if (clock.tick(Math.round(i * 10000 / hz) / 10, true, false)) frames.push(i);
  }
  expect(frames.length).toBeGreaterThan(2990);
  expect(frames.every((i, k) => i === k * Math.round(hz / 30))).toBe(true);
});

it("adapts to a slower screen without a catch-up burst", () => {
  const clock = new LiveQrClock(30);
  for (let i = 0; i < 144; i++) clock.tick(i * 1000 / 144, true, false);
  const frames: number[] = [];
  for (let i = 0; i < 3600; ++i) {
    if (clock.tick(1000 + i * 1001 / 60, true, false)) frames.push(i);
  }
  expect(frames.slice(6).every((i, k) => i - frames[k + 5] === 2)).toBe(true);
});
