import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScanRegion } from "@web/features/scanner/scanRegion";
import { useScannerFrameLoop } from "@web/hooks/useScannerFrameLoop";

function createVideoElement() {
  const video = document.createElement("video");

  Object.defineProperty(video, "readyState", {
    get: () => HTMLMediaElement.HAVE_ENOUGH_DATA,
    configurable: true,
  });
  Object.defineProperty(video, "videoWidth", {
    get: () => 2,
    configurable: true,
  });
  Object.defineProperty(video, "videoHeight", {
    get: () => 1,
    configurable: true,
  });

  return video;
}

function createCanvasContext() {
  return {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]),
    })),
  };
}

function createOverlayContext() {
  return {
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    closePath: vi.fn(),
    lineTo: vi.fn(),
    lineWidth: 0,
    moveTo: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: "",
  };
}

function createArgs(
  overrides?: Partial<Parameters<typeof useScannerFrameLoop>[0]>
) {
  const handleDecodedData = vi.fn();
  const setFps = vi.fn();
  const video = createVideoElement();
  const canvasContext = createCanvasContext();
  const overlayContext = createOverlayContext();
  const canvas = document.createElement("canvas");
  const overlay = document.createElement("canvas");
  const scanWorker = {
    postMessage: vi.fn(),
  };

  Object.defineProperty(canvas, "getContext", {
    value: vi.fn(() => canvasContext),
    configurable: true,
  });
  Object.defineProperty(overlay, "getContext", {
    value: vi.fn(() => overlayContext),
    configurable: true,
  });

  return {
    canvasContext,
    handleDecodedData,
    overlayContext,
    scanWorker,
    setFps,
    args: {
      barcodeDetectorRef: { current: null as { detect: ReturnType<typeof vi.fn> } | null },
      canvasRef: { current: canvas },
      decoderInitialized: false,
      fpsFrameCountRef: { current: 0 },
      fpsLastTimeRef: { current: 0 },
      handleDecodedData,
      hasCamera: false,
      isProcessingFrameRef: { current: false },
      isScanning: true,
      lastScanAtRef: { current: 0 },
      overlayRef: { current: overlay },
      requestRef: { current: 0 },
      scanWorkerRef: { current: scanWorker as unknown as Worker },
      scannerConfig: {
        scanInterval: 0,
        tryHarder: true,
      },
      setFps,
      useNativeDetector: false,
      videoRef: { current: video },
      ...overrides,
    },
  };
}

describe("useScannerFrameLoop", () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(performance, "now").mockReturnValue(1200);
    globalThis.requestAnimationFrame = vi.fn(() => 77);
    globalThis.cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
  });

  it("submits a visible live frame without waiting for buffered future frames", async () => {
    const { args, scanWorker } = createArgs();
    const video = args.videoRef.current!;
    const { result } = renderHook(() => useScannerFrameLoop(args));
    let state: number = HTMLMediaElement.HAVE_METADATA;
    Object.defineProperty(video, "readyState", { get: () => state });
    await act(async () => { await result.current.tick(); });
    expect(scanWorker.postMessage).not.toHaveBeenCalled();
    state = HTMLMediaElement.HAVE_CURRENT_DATA;
    await act(async () => { await result.current.tick(); });
    expect(scanWorker.postMessage).toHaveBeenCalledTimes(1);
  });

  function trackedFrame() {
    const scanRegion = new ScanRegion();
    const { args, canvasContext, scanWorker } = createArgs({ scanRegion });
    const video = args.videoRef.current!;
    Object.defineProperty(video, "videoWidth", { value: 1280 });
    Object.defineProperty(video, "videoHeight", { value: 720 });
    scanRegion.begin(1280, 720, 0);
    scanRegion.accept({
      type: "SCAN_RESULT", found: true,
      binaryData: Uint8Array.of(0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 42),
      location: {
        topLeftCorner: { x: 100, y: 200 }, topRightCorner: { x: 200, y: 200 },
        bottomLeftCorner: { x: 100, y: 300 }, bottomRightCorner: { x: 200, y: 300 },
      },
    });
    args.scannerConfig.tryHarder = false;
    return { args, video, canvasContext, scanWorker };
  }

  it("uses the Y plane in Turbo and falls back on the same frame after a copy error", async () => {
    const { args, canvasContext, scanWorker } = trackedFrame();
    const copyTo = vi.fn().mockResolvedValueOnce([{ offset: 0, stride: 132 }])
      .mockRejectedValueOnce(new Error("unsupported copy"));
    vi.stubGlobal("VideoFrame", class {
      format = "I420";
      codedWidth = 1280;
      codedHeight = 720;
      allocationSize = () => 132 * 132 * 1.5;
      copyTo = copyTo;
      close = vi.fn();
    });
    const { result } = renderHook(() => useScannerFrameLoop(args));
    await act(async () => { await result.current.tick(); });
    expect(canvasContext.drawImage).not.toHaveBeenCalled();
    expect(scanWorker.postMessage.mock.calls[0][0].grayscale).toHaveLength(132 * 132);
    for (let i = 0; i < 2; i++) {
      args.isProcessingFrameRef.current = false;
      await act(async () => { await result.current.tick(); });
    }
    expect(copyTo).toHaveBeenCalledTimes(2);
    expect(canvasContext.drawImage).toHaveBeenCalledTimes(2);
  });

  it("submits only the learned region while keeping the overlay at video size", async () => {
    const { args, video, canvasContext, scanWorker } = trackedFrame();
    const { result } = renderHook(() => useScannerFrameLoop(args));
    await act(async () => { await result.current.tick(); });
    expect(canvasContext.drawImage).toHaveBeenCalledWith(video, 84, 184, 132, 132, 0, 0, 132, 132);
    expect(scanWorker.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      width: 132, height: 132, regionX: 84, regionY: 184,
    }), expect.any(Array));
    expect(args.overlayRef.current).toMatchObject({ width: 1280, height: 720 });
  });

  it("transfers the original RGBA buffer without a main-thread grayscale pass", async () => {
    const { args, canvasContext, scanWorker, setFps } = createArgs();

    const { result } = renderHook(() => useScannerFrameLoop(args));

    await act(async () => {
      await result.current.tick();
    });

    expect(canvasContext.drawImage).toHaveBeenCalled();
    expect(scanWorker.postMessage).toHaveBeenCalledWith(
      {
        type: "SCAN",
        data: expect.any(ArrayBuffer),
        width: 2,
        height: 1,
        tryHarder: true,
      },
      [expect.any(ArrayBuffer)]
    );
    const posted = scanWorker.postMessage.mock.calls[0]?.[0]?.data as ArrayBuffer;
    expect(posted).toBe(canvasContext.getImageData.mock.results[0]?.value.data.buffer);
    expect(Array.from(new Uint8Array(posted))).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    expect(args.isProcessingFrameRef.current).toBe(true);
    expect(setFps).toHaveBeenCalledWith(1);
  });

  it.each(['capture', 'transfer'] as const)('unlocks and retries after a %s failure', async (failure) => {
    const { args, canvasContext, scanWorker } = createArgs();
    const failing = failure === 'capture' ? canvasContext.getImageData : scanWorker.postMessage;
    failing.mockImplementationOnce(() => { throw new Error('temporary capture failure'); });
    const { result } = renderHook(() => useScannerFrameLoop(args));
    await act(async () => { await result.current.tick(); });
    expect(args.isProcessingFrameRef.current).toBe(false);
    await act(async () => { await result.current.tick(); });
    expect(args.isProcessingFrameRef.current).toBe(true);
    expect(scanWorker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'SCAN' }), expect.any(Array));
  });

  it("uses BarcodeDetector directly in native mode and decodes the detected payload", async () => {
    const detector = {
      detect: vi.fn().mockResolvedValue([
        {
          rawValue: "abc",
          cornerPoints: [
            { x: 1, y: 1 },
            { x: 5, y: 1 },
            { x: 5, y: 4 },
            { x: 1, y: 4 },
          ],
        },
      ]),
    };
    const { args, handleDecodedData, overlayContext } = createArgs({
      barcodeDetectorRef: { current: detector },
      useNativeDetector: true,
    });

    const { result } = renderHook(() => useScannerFrameLoop(args));

    await act(async () => {
      await result.current.tick();
    });

    expect(detector.detect).toHaveBeenCalled();
    expect(handleDecodedData).toHaveBeenCalledWith(new TextEncoder().encode("abc"));
    expect(overlayContext.clearRect).toHaveBeenCalled();
    expect(overlayContext.beginPath).toHaveBeenCalled();
    expect(args.isProcessingFrameRef.current).toBe(false);
  });

  it("starts the animation loop only when camera and decoder are ready", async () => {
    const { args } = createArgs();

    const { rerender } = renderHook((currentArgs) => useScannerFrameLoop(currentArgs), {
      initialProps: args,
    });

    expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();

    rerender({
      ...args,
      decoderInitialized: true,
      hasCamera: true,
    });

    await waitFor(() => {
      expect(globalThis.requestAnimationFrame).toHaveBeenCalled();
    });
    expect(args.requestRef.current).toBe(77);
  });
});
