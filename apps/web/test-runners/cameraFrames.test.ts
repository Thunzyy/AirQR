import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraFrames } from "../src/features/scanner/cameraFrames";
import { ScanRegion } from "../src/features/scanner/scanRegion";

afterEach(() => vi.unstubAllGlobals());

describe("sensor frames", () => {
  it("uses the preview until a sensor frame arrives and closes each frame", async () => {
    // SAFETY: the processor stub only reads the first track from getVideoTracks.
    const source = { getVideoTracks: () => [{}] } as MediaStream;
    const close = vi.fn(), cancel = vi.fn(), tick = vi.fn(async () => {});
    // SAFETY: CameraFrames only closes the frame and passes it through to the mock.
    const frame = { close } as VideoFrame;
    let controller!: ReadableStreamDefaultController<VideoFrame>;
    vi.stubGlobal("MediaStreamTrackProcessor", class {
      readable = new ReadableStream<VideoFrame>({ start(c) { controller = c; }, cancel });
    });
    const frames = new CameraFrames();
    expect(frames.receiving(source, tick)).toBe(false);
    controller.enqueue(frame);
    await Promise.resolve();
    await Promise.resolve();
    expect(tick).toHaveBeenCalledWith(frame);
    expect(close).toHaveBeenCalledOnce();
    expect(frames.receiving(source, tick)).toBe(true);
    frames.stop();
    expect(cancel).toHaveBeenCalledOnce();
    expect(frames.receiving(null, tick)).toBe(false);
  });

  it("keeps the preview when the processor is unavailable", () => {
    // SAFETY: the processor stub only reads the first track from getVideoTracks.
    const source = { getVideoTracks: () => [{}] } as MediaStream;
    vi.stubGlobal("MediaStreamTrackProcessor", undefined);
    expect(new CameraFrames().receiving(source, vi.fn())).toBe(false);
  });

  it("filters repeated packets while preserving files with matching header and ESI", () => {
    const scan = new ScanRegion();
    scan.begin(1920, 1080, 1);
    const bytes = new Uint8Array(2946);
    bytes.set([0, 1, 2, 3, 11, 120]);
    scan.recordDirect(bytes);
    expect(scan.acceptRecovery(bytes.slice())).toBe(false);
    bytes[10] = 123;
    expect(scan.acceptRecovery(bytes)).toBe(true);
    expect(scan.acceptRecovery(bytes)).toBe(false);
    scan.begin(1920, 1080, 2);
    expect(scan.acceptRecovery(bytes)).toBe(true);
  });
});
