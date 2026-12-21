import { zoneField } from "./zoneField";

type Point = { x: number; y: number };
type Project = (x: number, y: number, point?: Point) => number;

// Estimate where module boundaries actually fall in each part of the QR.
// Measure in QR coordinates so that rotations and perspective affect both
// the edge probes and the final module centers in exactly the same way.
export function localGeometry({ data, width, height }: ImageData, n: number, project: Project) {
  const count = Math.round(n / 12);
  const step = n / count;
  const point = { x: 0, y: 0 };
  const stride = 4 * width;
  const brightness = (i: number) => data[i] + 2 * data[i + 1] + data[i + 2];
  function sample(x: number, y: number) {
    if (project(x, y, point) < 0) return -1;
    const px = point.x - 0.5, py = point.y - 0.5;
    const ix = Math.floor(px), iy = Math.floor(py);
    if (ix < 0 || iy < 0 || ix + 1 >= width || iy + 1 >= height) return -1;
    const i = iy * stride + ix * 4;
    const fx = px - ix, fy = py - iy;
    return (1 - fy) * ((1 - fx) * brightness(i) + fx * brightness(i + 4))
      + fy * ((1 - fx) * brightness(i + stride) + fx * brightness(i + stride + 4));
  }

  // Fold edge strength over one module. A circular mean keeps an edge
  // near a half-module displacement from averaging back to zero.
  const bins = 6;
  const energy = new Float64Array(bins);
  const angle = (i: number) => 2 * Math.PI * ((i + 0.5) / bins - 0.5);
  const cos = energy.map((_, i) => Math.cos(angle(i)));
  const sin = energy.map((_, i) => Math.sin(angle(i)));
  function displacement(col: number, row: number, vertical: boolean) {
    energy.fill(0);
    const right = Math.round((col + 1) * step), bottom = Math.round((row + 1) * step);
    for (let y = Math.round(row * step) + 1; y < bottom; y += 3) {
      for (let x = Math.round(col * step) + 1; x < right; x += 3) {
        let last = sample(x - 0.5, y - 0.5);
        for (let i = 0; i < bins; i++) {
          const t = (i + 1) / bins;
          const next = vertical ? sample(x - 0.5, y - 0.5 + t) : sample(x - 0.5 + t, y - 0.5);
          if (last >= 0 && next >= 0) energy[i] += (next - last) ** 2;
          last = next;
        }
      }
    }
    let re = 0, im = 0, sum = 0;
    for (let i = 0; i < bins; i++) {
      re += energy[i] * cos[i];
      im += energy[i] * sin[i];
      sum += energy[i];
    }
    if (sum < 40000 || Math.hypot(re, im) < 0.18 * sum) return;
    return Math.atan2(im, re) / (2 * Math.PI);
  }

  function field(vertical: boolean) {
    const values = new Float32Array(count * count);
    // Follow the smooth displacement from the center towards the edges.
    // Pick the nearest period to avoid a whole-cell jump between tiles.
    const center = Math.floor(count / 2);
    for (let r = 0; r < count; r++) {
      const row = r % 2 ? center - (r + 1) / 2 : center + r / 2;
      for (let c = 0; c < count; c++) {
        const col = c % 2 ? center - (c + 1) / 2 : center + c / 2;
        const i = row * count + col;
        const delta = displacement(col, row, vertical);
        if (delta === undefined) continue;
        const inward = row === center ? Math.sign(center - col) : count * Math.sign(center - row);
        const prior = values[i + inward];
        const shift = delta + Math.round(prior - delta);
        values[i] = Math.max(-0.75, Math.min(0.75, shift));
      }
    }
    return zoneField(values, count, step, 0.75);
  }
  const dx = field(false), dy = field(true);
  return (x: number, y: number, out: Point) => project(x + dx(x, y), y + dy(x, y), out);
}
