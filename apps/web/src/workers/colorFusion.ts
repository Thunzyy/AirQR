import { qrHeaderLength } from "./qrHeader";

type ColorGrid = {
  labels: Uint8Array;
  layers: number;
  confidence: Uint8Array; // One byte per color bit, in module order.
};

type Capture = ColorGrid & { packet: Uint8Array; time: number };

function compatible(a: Capture, b: Capture) {
  if (b.time - a.time > 160 || a.layers !== b.layers || a.labels.length !== b.labels.length ||
      a.packet.length !== b.packet.length || !a.packet.every((byte, i) => byte === b.packet[i])) return false;
  // A reused primary packet can accompany different secondary packets.
  // Reject a transition if even one color plane has changed substantially.
  for (let bit = 1; bit < a.layers; bit++) {
    let changed = 0;
    for (let i = 0; i < a.labels.length; i++) {
      changed += ((a.labels[i] ^ b.labels[i]) >> bit) & 1;
    }
    if (changed > a.labels.length / 5) return false;
  }
  return true;
}

export class ColorFusion {
  private recent: Capture[];

  constructor() {
    this.recent = [];
  }

  // Tracking and reacquisition may inspect one exposure twice. Both attempts
  // read the same history and replace, rather than accumulate, this exposure.
  begin(time: number) {
    const prior = this.recent;
    this.recent = [];
    return (packet: Uint8Array, grid: ColorGrid) => {
      const current = { ...grid, packet, time };
      const { labels, layers, confidence } = grid;
      const single = { labels, captures: 1 };
      if (!qrHeaderLength(packet)) return single;
      const previous: Capture[] = [];
      for (const capture of prior) {
        if (!compatible(capture, current)) break;
        previous.push(capture);
      }
      this.recent = [current, ...previous.slice(0, 1)];
      if (!previous.length) return single;

      // Only vote on color. The primary packet was verified independently.
      const fused = labels.slice();
      for (let i = 0; i < labels.length; i++) {
        if (labels[i] === previous[0].labels[i] && (!previous[1] || labels[i] === previous[1].labels[i])) continue;
        for (let bit = 1; bit < layers; bit++) {
          const index = i * (layers - 1) + bit - 1;
          let margin = confidence[index];
          for (const other of previous) {
            const changed = (other.labels[i] ^ labels[i]) & (1 << bit);
            margin += changed ? -other.confidence[index] : other.confidence[index];
          }
          if (margin < 0) fused[i] ^= 1 << bit;
        }
      }
      return { labels: fused, captures: 1 + previous.length };
    };
  }
}

export type FuseColors = ReturnType<ColorFusion["begin"]>;
