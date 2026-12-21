// Each original primary contains a different symbol of the same synthetic
// file. Repack consecutive primary QR planes for fair multi-palette tests.
export function sequence(ref, layers) {
  if (layers === 3) return ref;
  if (ref.size !== 129 || ref.layers !== 3 || ref.frames.length !== 159 ||
      (layers !== 2 && layers !== 4)) throw Error("Unexpected optical fixture");
  const source = Array(159);
  for (const f of ref.frames) {
    const id = new DataView(f.packet.buffer, f.packet.byteOffset).getUint32(31);
    if (f.packet[0] !== 2 || id >= source.length || source[id]) throw Error("Invalid symbol");
    source[id] = f;
  }
  // The original GIF rotates triples (A,B,C), (B,C,A), (C,A,B).
  // Dropping the low bit therefore yields B,C then C,A then A,B.
  if (layers === 2) {
    const frames = ref.frames.map(f => {
      const id = new DataView(f.packet.buffer, f.packet.byteOffset).getUint32(31);
      const next = id - id % 3 + (id + 1) % 3;
      return { packet: source[next].packet, labels: f.labels.map(v => v >> 1) };
    });
    return { size: ref.size, layers, frames };
  }
  const frames = source.map((_, i) => {
    const first = i * layers % source.length;
    const labels = new Uint8Array(ref.size ** 2);
    for (let k = 0; k < layers; k++) {
      const bits = source[(first + k) % source.length].labels;
      for (let j = 0; j < bits.length; j++) labels[j] |= (bits[j] & 1) << k;
    }
    return { packet: source[first].packet, labels };
  });
  return { size: ref.size, layers, frames };
}
