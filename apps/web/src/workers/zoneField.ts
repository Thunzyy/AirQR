// Samples are at the centers of equally spaced zones in module coordinates.
// Extend the last slope to the edge for exposure, clamp for geometry.
export function zoneField(values: Float32Array, count: number, step: number, limit: number, extend = false) {
  function axis(position: number) {
    const t = position / step - 0.5;
    return extend ? t : Math.max(0, Math.min(count - 1, t));
  }
  return (x: number, y: number) => {
    const u = axis(x), v = axis(y);
    const col = Math.max(0, Math.min(count - 2, Math.floor(u)));
    const row = Math.max(0, Math.min(count - 2, Math.floor(v)));
    const i = row * count + col, fx = u - col, fy = v - row;
    const value = (1 - fy) * ((1 - fx) * values[i] + fx * values[i + 1])
      + fy * ((1 - fx) * values[i + count] + fx * values[i + count + 1]);
    return Math.max(-limit, Math.min(limit, value));
  };
}
