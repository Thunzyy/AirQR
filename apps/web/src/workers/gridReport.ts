import { compareGrid, type GridReference } from "./gridComparison";

export type GridSample = {
  packet: Uint8Array;
  size: number;
  labels: Uint8Array;
  single?: Uint8Array;
  path: number;
  view: number;
  rgb: number[];
};

export type GridJob = {
  samples: GridSample[];
  data: Uint8Array;
  filename: string;
};

const zeros = (n: number) => Array<number>(n).fill(0);

export function gridReport(samples: GridSample[], reference?: GridReference, source = 0) {
  // 0 unavailable, 1 exact test sequence, 2 replayed GIF, 3 replayed live.
  const report = {
    source: reference ? source : 0, sampled: samples.length, compared: 0, distinct: 0, modules: 0,
    errors: zeros(3), toDark: zeros(3), regions: zeros(27), confusion: zeros(64),
    views: zeros(4), viewErrors: zeros(12), belowOnePercent: zeros(3),
    fused: 0, before: zeros(3), after: zeros(3), paths: zeros(3), swatches: zeros(24),
  };
  if (!reference) return report;
  const seen = new Set<number>();
  const add = (output: number[], input: number[]) => {
    for (let i = 0; i < output.length; i++) output[i] += input[i];
  };
  for (const { packet, labels, size, single, path, view, rgb } of samples) {
    const matched = compareGrid(reference, packet, labels, size, 3);
    if (!matched) continue;
    seen.add(matched.frame);
    report.compared++;
    report.modules = size;
    report.paths[path]++;
    report.views[view]++;
    matched.errors.forEach((errors, bit) => {
      report.viewErrors[3 * view + bit] += errors;
      if (100 * errors < size ** 2) report.belowOnePercent[bit]++;
    });
    add(report.swatches, rgb);
    add(report.errors, matched.errors);
    add(report.toDark, matched.toDark);
    add(report.regions, matched.regions);
    add(report.confusion, matched.confusion);
    if (single) {
      const first = compareGrid(reference, packet, single, size, 3);
      if (!first) continue;
      report.fused++;
      add(report.before, first.errors);
      add(report.after, matched.errors);
    }
  }
  report.distinct = seen.size;
  if (!seen.size) report.source = 0;
  return report;
}

export type GridReport = ReturnType<typeof gridReport>;
