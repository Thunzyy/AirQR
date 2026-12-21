// The 159 packets repeat after 53 three-layer frames (5.3 s at 10 Hz).
// Count a packet only once even if the camera sees the same QR many times.
export class Trial {
  index = 0;
  profile = 1;
  best = 1;
  results = [];
  seen = new Set();

  constructor(now, layers = 3) {
    this.limit = layers === 4 ? 3900 : 5300;
    this.start = now;
  }

  credit(primary, extra = []) {
    const before = this.seen.size;
    for (const packet of [primary, ...extra]) {
      // The verified synthetic sequence uses mode 2, one chunk.
      if (packet.length >= 35 && packet[0] === 2) {
        this.seen.add(new DataView(packet.buffer, packet.byteOffset).getUint32(31));
      }
    }
    return this.seen.size - before;
  }

  finish(batch, now) {
    const phase = this.index % 10;
    const previous = this.report ?? this.start;
    batch.elapsed = Math.max(0, Math.round(now - previous));
    batch.profile = this.profile;
    batch.window = this.index;
    batch.end = Number(now - this.start >= this.limit - 1100);
    this.report = now;
    if (!batch.end) return;
    if (phase < 4) {
      this.results.push({ rate: now - this.start < this.limit ? this.seen.size * 1000 / (now - this.start) : NaN, count: this.seen.size });
      if (phase === 3) {
        const [a, b, c, d] = this.results;
        // A B B A. Switch away from the scanner only when both pairs
        // favor the full frame and there was sufficient signal in each.
        this.best = b.count >= 20 && c.count >= 20 &&
          b.rate > 1.05 * a.rate && c.rate > 1.05 * d.rate ? 0 : 1;
        this.results = [];
      }
    }
    this.index++;
    this.profile = [1, 0, 0, 1][this.index % 10] ?? this.best;
    this.start = now;
    this.seen.clear();
  }
}
