import { afterEach, describe, expect, it, vi } from "vitest";
import { copyLuma, ExtraFrameDecoder } from "../src/features/scanner/lumaCapture";
import { lumaPlane } from "../src/workers/livePlanes";

afterEach(() => vi.unstubAllGlobals());

const video = document.createElement("video");
Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
const region = { x: 16, y: 8, w: 4, h: 2 };
const header = Uint8Array.of(0, 0, 0, 5, 0, 1);

function camera(format = "I420", stride = 4) {
  const close = vi.fn();
  const copyTo = vi.fn(async (buffer: ArrayBuffer) => {
    new Uint8Array(buffer).fill(127);
    return [{ offset: 0, stride }];
  });
  vi.stubGlobal("VideoFrame", class {
    format = format;
    codedWidth = 1280;
    codedHeight = 720;
    allocationSize = () => 12;
    copyTo = copyTo;
    close = close;
  });
  return { close, copyTo };
}

describe("Turbo camera", () => {
  it.each(["I420", "NV12"])("reads just the packed brightness plane of %s", async format => {
    const { close, copyTo } = camera(format);
    const y = await copyLuma(video, region);
    expect(y).toEqual(new Uint8Array(8).fill(127));
    expect(copyTo).toHaveBeenCalledWith(expect.any(ArrayBuffer), {
      rect: { x: 16, y: 8, width: 4, height: 2 },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("releases frames on unsupported layouts and failed copies", async () => {
    for (const [format, stride] of [["RGBA", 4], ["I420", 8]] as const) {
      const { close } = camera(format, stride);
      expect(await copyLuma(video, region)).toBeUndefined();
      expect(close).toHaveBeenCalledOnce();
    }
    const { close, copyTo } = camera();
    copyTo.mockRejectedValueOnce(new Error("unsupported"));
    await expect(copyLuma(video, region)).rejects.toThrow("unsupported");
    expect(close).toHaveBeenCalledOnce();
  });

  it("bounds work and rejects stale replies and unrelated packets", async () => {
    const { copyTo } = camera();
    const postMessage = vi.fn();
    const terminate = vi.fn();
    const worker = { postMessage, terminate, onmessage: vi.fn() };
    vi.stubGlobal("Worker", class { constructor() { return worker; } });
    const decoder = new ExtraFrameDecoder();
    const accept = vi.fn();
    const submit = () => decoder.submit(video, region, header, accept);
    const respond = (requestId: number, size = 5) => worker.onmessage({ data: {
      type: "SCAN_RESULT", requestId, found: true,
      binaryData: Uint8Array.of(0, 0, 0, size, 0, 1, 0, 0, 0, 0, 42),
    } });
    await Promise.all([submit(), submit()]);
    expect(copyTo).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenCalledOnce();
    respond(0);
    expect(decoder.available).toBe(false);
    respond(1, 6);
    expect(accept).not.toHaveBeenCalled();
    await submit();
    respond(2);
    expect(accept).toHaveBeenCalledOnce();
    await submit();
    decoder.stop();
    respond(3);
    expect(accept).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("rectifies a luma grid with a white border and rejects low contrast", () => {
    vi.stubGlobal("ImageData", class {
      data: Uint8ClampedArray;
      constructor(public width: number, public height: number) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    });
    const corners = {
      topLeftCorner: { x: 0, y: 0 }, topRightCorner: { x: 21, y: 0 },
      bottomLeftCorner: { x: 0, y: 21 }, bottomRightCorner: { x: 21, y: 21 },
    };
    const data = new Uint8Array(441).fill(230);
    expect(lumaPlane(data, 21, 21, corners, 1)).toBeUndefined();
    for (const [x, y] of [[3, 3], [17, 3], [3, 17], [9, 8]]) data[21 * y + x] = 18;
    const plane = lumaPlane(data, 21, 21, corners, 1)!;
    expect(plane.width).toBe(29);
    expect(plane.data[0]).toBe(255);
    expect(plane.data[4 * (29 * 12 + 13)]).toBe(0);
    expect(plane.data[4 * (29 * 12 + 14)]).toBe(255);
  });
});
