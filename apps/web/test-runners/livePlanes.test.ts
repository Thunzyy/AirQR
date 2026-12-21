import { afterEach, expect, it, vi } from "vitest";
import { livePalette } from "../src/workers/livePalette";
import { normalizeScanWorkerMessage } from "../src/workers/scanWorkerMessages";
import { qrPlanes } from "../src/workers/livePlanes";

afterEach(() => vi.unstubAllGlobals());

const location = {
  topLeftCorner: {x: 4, y: 8}, topRightCorner: {x: 49, y: 8},
  bottomLeftCorner: {x: 4, y: 53}, bottomRightCorner: {x: 49, y: 53},
};

function capture(depth: number, kind = "cast") {
  class Frame {
    readonly colorSpace = "srgb";
    data: Uint8ClampedArray<ArrayBuffer>;
    constructor(public width: number, public height: number) {
      this.data = new Uint8ClampedArray(width * height * 4).fill(255);
    }
  }
  vi.stubGlobal("ImageData", Frame);
  const frame = new Frame(53, 57);
  const palette = livePalette(depth);
  for (let y = 0; y < 57; y++) {
    for (let x = 0; x < 53; x++) {
      const strip = y < 4;
      if (strip && (kind === "missing" || y === 2)) continue;
      const i = strip ? Math.floor(x * palette.length / 53) : (x + y) % palette.length;
      const rgb = palette[i].map((c,k) => [42,23,37][k] + c * [0.61,0.65,0.52][k]);
      // Synthetic saturation beyond the measured black/white range.
      if (kind === "saturated" || kind === "reversed") {
        const colors = [[25,25,25], [190,195,30], [20,20,195], [155,155,155]];
        const index = kind === "reversed" && (i === 1 || i === 2) ? 3 - i : i;
        rgb.splice(0, 3, ...colors[index]);
      }
      if (kind === "gray") rgb.fill((rgb[0]+rgb[1]+rgb[2])/3);
      frame.data.set(rgb, 4*(x+y*53));
    }
  }
  return frame;
}

it.each([2,3,4])("recovers %i planes under channel gain changes and strip glare", depth => {
  const planes = qrPlanes(capture(depth), location, 7, false);
  for (let bit = 1; bit < depth; bit++) {
    const plane = planes.next().value;
    if (!plane) throw Error("missing color plane");
    for (let x = 4; x < 49; x++) {
      expect(plane.data[4*(x + 4*53)]).toBe((x+8) & (1<<bit) ? 255 : 0);
    }
  }
  expect(planes.next().done).toBe(true);
});

it.each(["gray","missing"])("rejects a %s strip", kind => {
  expect([...qrPlanes(capture(4,kind), location, 7, false)]).toHaveLength(0);
});

it("distinguishes cropped calibration from an unrecognized palette", () => {
  const frame = capture(2);
  const diagnostic = {status:"geometry" as const};
  const cropped = {
    topLeftCorner: {x:4,y:4}, topRightCorner: {x:49,y:4},
    bottomLeftCorner: {x:4,y:49}, bottomRightCorner: {x:49,y:49},
  };
  expect([...qrPlanes(frame, cropped, 7, false, diagnostic)]).toHaveLength(0);
  expect(diagnostic.status).toBe("clipped");
});

it("retains only valid calibration diagnostics", () => {
  const packet = {type:"SCAN_RESULT", found:true, binaryData:new Uint8Array(10)};
  const calibration = {status:"matched", layers:3};
  expect(normalizeScanWorkerMessage({...packet, calibration})).toMatchObject({calibration});
  expect(normalizeScanWorkerMessage({...packet, calibration:{status:"matched", layers:9}}))
    .not.toHaveProperty("calibration");
});

it("uses the measured yellow and blue even beyond the white reference", () => {
  const planes = [...qrPlanes(capture(2, "saturated"), location, 7, false)];
  expect(planes).toHaveLength(1);
  for (let x = 4; x < 49; x++) {
    expect(planes[0].data[4*(x+4*53)]).toBe((x+8) & 2 ? 255 : 0);
  }
});

it("rejects swapped blue and yellow swatches", () => {
  expect([...qrPlanes(capture(2, "reversed"), location, 7, false)]).toHaveLength(0);
});
