/** Schedule each symbol on the closest available display refresh.
 * Keep the fractional remainder, but never replay a backlog after a stall. */
export class LiveQrClock {
  private readonly interval: number;
  private refresh?: number;
  private previous?: number;
  private deadline?: number;

  constructor(fps: number) {
    this.interval = 1000 / Math.max(1, Math.min(60, fps));
  }

  tick(time: number, ready: boolean, paused: boolean) {
    const delta = time - (this.previous ?? time);
    this.previous = time;
    if (delta > 2 && delta < 40) {
      // Ignore occasional skipped refreshes when estimating the next one.
      if (!this.refresh || delta < this.refresh * 1.5) {
        this.refresh = this.refresh ? this.refresh * 0.9 + delta * 0.1 : delta;
      }
    }
    if (paused) {
      this.deadline = undefined;
      this.refresh = undefined;
      return false;
    }
    const tolerance = Math.min(this.refresh ?? 0, this.interval) / 2;
    if (!ready || (this.deadline !== undefined && time + tolerance < this.deadline)) return false;
    const target = this.deadline ?? time;
    this.deadline = (time - target > tolerance + 1 ? time : target) + this.interval;
    return true;
  }
}
