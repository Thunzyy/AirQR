/** Start on the first available symbol and learn the display period while drawing. */
export class LiveQrClock {
  private interval = 0;
  private refresh?: number;
  private previous?: number;
  private deadline?: number;
  private changed = 0;

  constructor(fps: number) {
    this.setFps(fps);
  }

  setFps(fps: number) {
    const interval = 1000 / Math.max(1, Math.min(60, fps));
    if (interval === this.interval) return;
    this.interval = interval;
    this.deadline = undefined;
  }

  private observe(delta: number) {
    if (delta < 2 || delta > 50) return;
    if (!this.refresh) {
      this.refresh = delta;
    } else if (Math.abs(delta - this.refresh) < this.refresh * 0.2) {
      this.refresh += (delta - this.refresh) / 8;
      this.changed = 0;
    } else if (++this.changed >= 4) {
      // Ignore isolated missed callbacks but follow a move to a slower screen.
      this.refresh = delta;
      this.changed = 0;
    }
  }

  tick(time: number, ready: boolean, paused: boolean) {
    if (paused) {
      this.previous = this.deadline = this.refresh = undefined;
      this.changed = 0;
      return false;
    }
    if (this.previous !== undefined) this.observe(time - this.previous);
    this.previous = time;
    const period = this.refresh ?? 0;
    const tolerance = Math.min(period, this.interval) / 2;
    if (!ready || (this.deadline !== undefined && time + tolerance < this.deadline)) return false;

    // Keep an exact number of refreshes at e.g. 59.94 Hz / 30 fps. For
    // fractional ratios (144 Hz / 30 fps), carry the fractional remainder.
    const nearest = period && Math.round(this.interval / period) * period;
    const step = Math.abs(nearest - this.interval) <= this.interval * 0.004
      ? nearest : this.interval;
    const target = this.deadline ?? time;
    this.deadline = (time - target > tolerance + 1 ? time : target) + step;
    return true;
  }
}
