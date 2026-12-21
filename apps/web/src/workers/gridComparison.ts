// Only the opt-in test scanner installs a reference. Labels are palette indices
// from the sender, excluding both the calibration strip and the quiet zone.
export type GridReference = {
  size: number;
  layers: number;
  frames: { packet: Uint8Array; labels: Uint8Array }[];
};

export type GridComparison = {
  frame: number;
  errors: number[];
  toDark: number[];
  regions: number[]; // Nine row-major tiles per plane
  confusion: number[]; // Row = transmitted color, column = observed color
};

export function compareGrid(reference: GridReference, packet: Uint8Array,
                            observed: Uint8Array, size: number, layers: number): GridComparison | null {
  if (reference.size !== size || reference.layers !== layers || observed.length !== size * size ||
      !Number.isInteger(layers) || layers < 2 || layers > 4) return null;

  // A sequence number can recur in other files. Reject ambiguous matches,
  // including repeated base packets paired with different color planes.
  let frame = -1;
  for (let i = 0; i < reference.frames.length; i++) {
    const candidate = reference.frames[i].packet;
    if (candidate.length !== packet.length || !candidate.every((v, j) => v === packet[j])) continue;
    if (frame !== -1) return null;
    frame = i;
  }
  if (frame < 0) return null;
  const expected = reference.frames[frame].labels;
  if (expected.length !== observed.length) return null;

  const colors = 1 << layers;
  const errors = Array<number>(layers).fill(0);
  const toDark = Array<number>(layers).fill(0);
  const regions = Array<number>(9 * layers).fill(0);
  const confusion = Array<number>(colors * colors).fill(0);
  for (let i = 0; i < expected.length; i++) {
    const sent = expected[i], received = observed[i];
    if (sent >= colors || received >= colors) return null;
    confusion[sent * colors + received]++;
    const difference = sent ^ received;
    if (!difference) continue;
    const x = i % size, y = Math.floor(i / size);
    const tile = Math.floor(y * 3 / size) * 3 + Math.floor(x * 3 / size);
    for (let bit = 0; bit < layers; bit++) {
      if (!(difference & (1 << bit))) continue;
      errors[bit]++;
      toDark[bit] += (sent >> bit) & 1;
      regions[bit * 9 + tile]++;
    }
  }
  return { frame, errors, toDark, regions, confusion };
}
