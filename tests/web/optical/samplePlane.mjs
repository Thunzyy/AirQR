/** Sample module centers in a packed camera plane. Average the inner area
 * and estimate the split between the two levels independently per frame. */
export function samplePlane(data, width, height, location, chroma = false) {
  if (!location || data.length !== width * height) return;
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = location;
  const dx = a.x - b.x + c.x - d.x;
  const dy = a.y - b.y + c.y - d.y;
  const det = (b.x-c.x)*(d.y-c.y) - (d.x-c.x)*(b.y-c.y);
  if (!Number.isFinite(det) || Math.abs(det) < 177 * 177) return;
  const g = (dx*(d.y-c.y) - dy*(d.x-c.x)) / det;
  const h = (dy*(b.x-c.x) - dx*(b.y-c.y)) / det;
  const n = chroma ? 81 : 177;
  const samples = new Uint8Array(n * n);
  let total = 0;
  for (let y = 0; y < n; y++) {
    const t = (chroma ? 8 + y * 2 : y + 0.5) / 177;
    for (let x = 0; x < n; x++) {
      const s = (chroma ? 8 + x * 2 : x + 0.5) / 177;
      const w = (chroma ? 2 : 1) * (1 + g * s + h * t);
      const px = Math.round((a.x + (b.x*(1+g)-a.x)*s + (d.x*(1+h)-a.x)*t) / w);
      const py = Math.round((a.y + (b.y*(1+g)-a.y)*s + (d.y*(1+h)-a.y)*t) / w);
      if (!(px > 0 && py > 0 && px < width && py < height)) return;
      const i = py * width + px;
      const value = (data[i]+data[i-1]+data[i-width]+data[i-width-1]+2) >> 2;
      total += value;
      samples[y*n+x] = value;
    }
  }
  const mean = total / samples.length;
  let low = 0, count = 0;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] < mean) { low += samples[i]; count++; }
  }
  if (!count || count === samples.length) return;
  const dark = low / count, light = (total-low) / (samples.length-count);
  if (light - dark < (chroma ? 8 : 40)) return;
  const threshold = (dark+light)/2;
  const side = n + 8;
  const grayscale = new Uint8Array(side * side).fill(255);
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] < threshold) grayscale[(4 + Math.floor(i/n))*side + 4 + i%n] = 0;
  }
  return { grayscale, width: side, height: side };
}
