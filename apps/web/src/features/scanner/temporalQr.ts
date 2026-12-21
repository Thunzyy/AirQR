import type { ScanWorkerLocation } from "../../workers/scanWorkerMessages";

// A version 40 QR has 177 modules. Four alternating bars sit entirely
// outside the four-module quiet zone. Each display update advances one bar.
const N = 177;
const MARGIN = 18;
const SIDE = N + 2 * MARGIN;
export function markedFrame(qr: ImageData, sequence: number) {
  if (qr.width !== N + 8 || qr.height !== N + 8) return qr;
  const frame = new ImageData(SIDE, SIDE);
  const pixels = new Uint32Array(frame.data.buffer);
  pixels.fill(0xff000000);
  const source = new Uint32Array(qr.data.buffer, qr.data.byteOffset, qr.width * qr.height);
  for (let y = 0; y < qr.height; y++) {
    pixels.set(source.subarray(y * qr.width, (y + 1) * qr.width), (14 + y) * SIDE + 14);
  }
  const shift = (sequence % 4) * 3;
  for (const start of [11 - shift, 199 + shift]) {
    for (let i = MARGIN; i < SIDE - MARGIN; i++) {
      pixels.fill(0xffffffff, i * SIDE + start, i * SIDE + start + 3);
    }
  }
  return frame;
}

type Frame = {
  samples: Uint8Array;
  phase: number;
  weight: Float32Array;
  black: Float32Array;
  white: Float32Array;
};

function observe(data: Uint8Array, width: number, height: number, location: ScanWorkerLocation): Frame | undefined {
  if (data.length !== width * height) return;
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = location;
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x-c.x)*(d.y-c.y) - (d.x-c.x)*(b.y-c.y);
  if (!(Math.abs(det) > 4*N*N)) return;
  const g = (dx*(d.y-c.y) - dy*(d.x-c.x)) / det;
  const h = (dy*(b.x-c.x) - dx*(b.y-c.y)) / det;
  function sample(x: number, y: number) {
    const s = x/N, t = y/N, w = 1 + g*s + h*t;
    const px = Math.round((a.x + (b.x*(1+g)-a.x)*s + (d.x*(1+h)-a.x)*t)/w);
    const py = Math.round((a.y + (b.y*(1+g)-a.y)*s + (d.y*(1+h)-a.y)*t)/w);
    if (!(px > 0 && px < width && py > 0 && py < height)) return -1;
    const i = py*width + px;
    return (data[i]+data[i-1]+data[i-width]+data[i-width-1]+2) >> 2;
  }
  const bars = new Uint8Array(N*4);
  const energy = new Float64Array(4);
  let contrast = 0;
  for (let y = 0; y < N; y++) {
    for (let k = 0; k < 4; k++) {
      const p = 5.5 + 3*k;
      const l = sample(-p, y+.5), r = sample(N+p, y+.5);
      if (l < 0 || r < 0) return;
      const value = (l+r) >> 1;
      bars[4*y+k] = value;
      energy[k] += value;
      energy[(k+1)%4] += value;
      contrast += value;
    }
  }
  // Reject unmarked, clipped and nearly uniform margins before scanning the grid.
  const peak = Math.max(...energy);
  if (peak < N*20 || peak < contrast*.68) return;
  const phase = energy.indexOf(peak);
  const samples = new Uint8Array(N*N);
  let sum = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const value = sample(x+.5, y+.5);
      if (value < 0) return;
      samples[y*N+x] = value;
      sum += value;
    }
  }

  const mean = sum / samples.length;
  const weight = new Float32Array(N), black = new Float32Array(N), white = new Float32Array(N);
  for (let y = 0; y < N; y++) {
    // Smooth the two active bars and subtract the two inactive bars.
    let current = 0, previous = 0, background = 0;
    for (let r = Math.max(0, y-3); r <= Math.min(N-1, y+3); r++) {
      current += bars[4*r+phase];
      previous += bars[4*r+(phase+3)%4];
      background += (bars[4*r+(phase+1)%4] + bars[4*r+(phase+2)%4]) / 2;
    }
    current = Math.max(0, current-background);
    previous = Math.max(0, previous-background);
    weight[y] = current / (current+previous || 1);
    let low = 0, dark = 0, high = 0, light = 0;
    for (let x = 0; x < N; x++) {
      const value = samples[y*N+x];
      if (value < mean*.55) { low += value; dark++; }
      if (value > mean*1.45) { high += value; light++; }
    }
    black[y] = dark > 8 ? low/dark : mean*.24;
    white[y] = light > 8 ? high/light : mean*1.76;
  }
  return { samples, phase, weight, black, white };
}

// For each module, model a camera reading as a mixture of two successive
// black/white values. Dynamic programming in both directions gives the
// minimum squared residual for either color at the central display instant.
function reconstruct(frames: Frame[]) {
  const size = N+8;
  const grid = new Uint8Array(size*size).fill(255);
  const weight = new Float32Array(6), low = new Float32Array(6), scale = new Float32Array(6);
  for (let y = 0; y < N; y++) {
    for (let i = 0; i < 6; i++) {
      const frame = frames[i];
      const expected = (frames[2].phase + i + 2) % 4;
      weight[i] = frame.phase === expected ? frame.weight[y] : frame.phase === (expected+1)%4 ? 0 : 1;
      low[i] = frame.black[y];
      scale[i] = 1 / Math.max(1, frame.white[y] - low[i]);
    }
    for (let x = 0; x < N; x++) {
      let dark = 0, light = 0, forward = 0;
      for (let step = 0; step < 6; step++) {
        const i = step < 3 ? step : 8-step;
        const value = (frames[i].samples[y*N+x] - low[i]) * scale[i];
        const w = step < 3 ? weight[i] : 1-weight[i];
        const nextDark = Math.min(dark+value*value, light+(value-1+w)**2);
        light = Math.min(dark+(value-w)**2, light+(value-1)**2);
        dark = nextDark;
        if (step === 2) {
          forward = dark-light;
          dark = light = 0;
        }
      }
      if (forward+dark-light < 0) grid[(y+4)*size+x+4] = 0;
    }
  }
  return grid;
}

export class TemporalQr {
  private frames: Frame[] = [];
  private stamp = -Infinity;
  private header?: Uint8Array;

  get active() {
    return this.frames.length >= 2 && this.frames.some(f => f.phase !== this.frames[0].phase);
  }

  reset() {
    this.frames = [];
    this.header = undefined;
    this.stamp = -Infinity;
  }

  push(data: Uint8Array, width: number, height: number, location: ScanWorkerLocation,
       header: Uint8Array, now: number) {
    if (header !== this.header || now <= this.stamp || now-this.stamp > 62) this.reset();
    const frame = observe(data, width, height, location);
    if (!frame) {
      this.reset();
      return;
    }
    this.header = header;
    this.stamp = now;
    this.frames.push(frame);
    if (this.frames.length > 6) this.frames.shift();
    if (this.frames.length === 6 && this.active) return reconstruct(this.frames);
  }
}
