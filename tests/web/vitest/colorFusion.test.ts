import { describe, expect, it } from "vitest";
import { ColorFusion } from "@web/workers/colorFusion";

const packet = Uint8Array.of(0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 42);
function sample(color: number, strength: number, n = 21, layers = 3) {
  const labels = new Uint8Array(n * n);
  labels[42] = color;
  return { labels, layers, confidence: new Uint8Array(n * n * (layers - 1)).fill(strength) };
}

describe("consecutive captures of a color QR", () => {
  it("uses bit confidence, leaves luminance untouched and never votes twice for a retried capture", () => {
    const fusion = new ColorFusion();
    const first = sample(6, 90);
    first.confidence[42 * 2 + 1] = 10;
    fusion.begin(0)(packet, first);
    const retry = fusion.begin(33);
    const current = sample(1, 60);
    expect(retry(packet, current).labels[42]).toBe(3);
    expect(retry(packet, current).labels[42]).toBe(3);
    expect(current.labels[42]).toBe(1);
    expect(fusion.begin(67)(packet, current).labels[42]).toBe(1);
    expect(fusion.begin(100)(packet, current).captures).toBe(3);
  });

  it("isolates packet contents, grid size, layer count, age and missing captures", () => {
    const foreign = packet.slice();
    foreign[10]++;
    for (const change of ["packet", "size", "layers", "age", "missing"]) {
      const fusion = new ColorFusion();
      fusion.begin(0)(packet, sample(6, 250));
      if (change === "missing") fusion.begin(33);
      const next = fusion.begin(change === "age" ? 500 : 66);
      const input = sample(0, 10, change === "size" ? 25 : 21, change === "layers" ? 2 : 3);
      const result = next(change === "packet" ? foreign : packet, input);
      expect(result.captures).toBe(1);
      expect(result.labels[42]).toBe(0);
    }
  });

  it("discards incompatible color planes even when the primary payload repeats", () => {
    const fusion = new ColorFusion();
    const first = sample(2, 255);
    first.labels.fill(2);
    fusion.begin(0)(packet, first);
    expect(fusion.begin(33)(packet, sample(0, 20)).captures).toBe(1);
  });
});
