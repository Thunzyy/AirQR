import { describe, expect, it } from "vitest";
import { layerOutcome, measureAmbiguity, measureGrid, newLayerMeasurement } from "@web/workers/layerMeasurements";
import { normalizeScanWorkerMessage } from "@web/workers/scanWorkerMessages";

describe("opt-in color plane measurements", () => {
  it("counts ambiguous decisions only on bits that the alternative would flip", () => {
    const planes = Array.from({ length: 3 }, newLayerMeasurement);
    measureAmbiguity(planes, [100, 100, 110, 125, 160, 200, 125, 115], 0);
    measureAmbiguity(planes, [9, 60, 30, 20, 10, 70, 90, 50], 0);
    expect(planes.map(p => p.ambiguous)).toEqual([1, 1, 2]);
    expect(planes.map(p => p.tested)).toEqual([2, 2, 2]);
  });

  it("isolates damaged finder, timing and format cells on the affected bit", () => {
    const n = 21;
    const labels = new Uint8Array(n * n);
    for (const [left, top] of [[0, 0], [14, 0], [0, 14]]) {
      for (let i = 1; i <= 5; i++) {
        for (const [x, y] of [[1, i], [5, i], [i, 1], [i, 5]]) labels[(y + top) * n + x + left] = 7;
      }
    }
    for (const i of [9, 11]) labels[6 * n + i] = labels[i * n + 6] = 7;
    labels[3 * n + 3] ^= 2;
    labels[6 * n + 9] ^= 4;
    labels[8 * n + 7] ^= 4;
    const planes = Array.from({ length: 3 }, newLayerMeasurement);
    planes.forEach((plane, bit) => measureGrid(plane, labels, n, bit));
    expect(planes.map(p => [p.finderErrors, p.timingErrors, p.formatDisagreements]))
      .toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 1]]);
    expect(planes[0].dark).toBe(21 * 21 - 3 * 16 - 4);
  });

  it("separates decoder failures from invalid or unrelated AirQR packets", () => {
    const bytes = new Uint8Array([0, 0, 0, 10, 0, 1, 0, 0, 0, 1, 42]);
    const good = { bytes, error: "", isValid: true };
    expect(layerOutcome()).toBe("undetected");
    expect(layerOutcome({ ...good, isValid: false, error: "ChecksumError" })).toBe("checksum");
    expect(layerOutcome({ ...good, isValid: false, error: "FormatError" })).toBe("format");
    expect(layerOutcome({ ...good, isValid: false })).toBe("invalid");
    expect(layerOutcome({ ...good, bytes: bytes.slice(0, 7) }, bytes)).toBe("header");
    const foreign = bytes.slice();
    foreign[3]++;
    expect(layerOutcome(good, foreign)).toBe("foreign");
    expect(layerOutcome(good, bytes)).toBe("accepted");
    const result = normalizeScanWorkerMessage({
      type: "SCAN_RESULT", found: true, binaryData: bytes,
      calibration: { status: "matched", layers: 3, grid: { planes: [newLayerMeasurement()] } },
    });
    expect(result).not.toHaveProperty("calibration.grid");
  });
});
