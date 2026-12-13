import type { ScanRegion } from "../features/scanner/scanRegion";
import { copyLuma, ExtraFrameDecoder } from "../features/scanner/lumaCapture";
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";

import { createLogger } from "../utils/logger";
import type { ScanWorkerRequest } from "../workers/scanWorkerMessages";
import type { BarcodeDetectionResult, BarcodeDetectorLike } from "../features/scanner/barcodeDetector";

const logger = createLogger("hooks:useScannerFrameLoop");

type UseScannerFrameLoopArgs = {
  barcodeDetectorRef: MutableRefObject<BarcodeDetectorLike | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  decoderInitialized: boolean;
  fpsFrameCountRef: MutableRefObject<number>;
  fpsLastTimeRef: MutableRefObject<number>;
  handleDecodedData: (binaryData: Uint8Array) => void;
  hasCamera: boolean;
  isProcessingFrameRef: MutableRefObject<boolean>;
  isScanning: boolean;
  lastScanAtRef: MutableRefObject<number>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  requestRef: MutableRefObject<number>;
  resetGenerationRef?: MutableRefObject<number>;
  scanRegion?: ScanRegion;
  scanRequestIdRef?: MutableRefObject<number>;
  scanWorkerRef: MutableRefObject<Worker | null>;
  scannerConfig: {
    scanInterval: number;
    tryHarder: boolean;
  };
  setFps: (value: number) => void;
  useNativeDetector: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
};

export function useScannerFrameLoop({
  barcodeDetectorRef,
  canvasRef,
  decoderInitialized,
  fpsFrameCountRef,
  fpsLastTimeRef,
  handleDecodedData,
  hasCamera,
  isProcessingFrameRef,
  isScanning,
  lastScanAtRef,
  overlayRef,
  requestRef,
  resetGenerationRef,
  scanRegion,
  scanRequestIdRef,
  scanWorkerRef,
  scannerConfig,
  setFps,
  useNativeDetector,
  videoRef,
}: UseScannerFrameLoopArgs) {
  const [extra] = useState(() => new ExtraFrameDecoder());
  const lumaEnabled = useRef(true);
  const lumaCount = useRef(0);
  useEffect(() => () => extra.stop(), [extra, hasCamera, isScanning]);

  useEffect(() => () => scanRegion?.exposure.stop(), [hasCamera, isScanning, scanRegion]);

  const tick = useCallback(async () => {
    if (!isScanning || !videoRef.current || !canvasRef.current) {
      return;
    }

    const turbo = !useNativeDetector && scannerConfig.scanInterval === 0 &&
      !scannerConfig.tryHarder && lumaEnabled.current && "VideoFrame" in globalThis;
    const overflow = isProcessingFrameRef.current;
    if (overflow && (!turbo || !scanRegion?.monoHeader || !extra.available)) return;

    const now = performance.now();
    if (
      scannerConfig.scanInterval > 0 &&
      now - lastScanAtRef.current < scannerConfig.scanInterval
    ) {
      return;
    }
    lastScanAtRef.current = now;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    if (video.readyState !== video.HAVE_ENOUGH_DATA || !ctx) {
      return;
    }
    if (!useNativeDetector && !scanWorkerRef.current) return;

    const frameGeneration = resetGenerationRef?.current ?? 0;
    const region = !useNativeDetector
      ? scanRegion?.begin(video.videoWidth, video.videoHeight, frameGeneration)
      : undefined;
    const header = turbo && region ? scanRegion?.monoHeader : undefined;
    if (overflow && !header) return;
    const stream = video.srcObject;
    if (!overflow) {
      const track = turbo && stream && "getVideoTracks" in stream ? stream.getVideoTracks()[0] : undefined;
      scanRegion?.exposure.update(track, header, now);
    }

    // Count actual analysis submissions, just like the native iOS pipeline.
    fpsFrameCountRef.current += 1;
    const fpsDelta = now - fpsLastTimeRef.current;
    if (fpsDelta >= 1000) {
      setFps(Math.round((fpsFrameCountRef.current * 1000) / fpsDelta));
      fpsFrameCountRef.current = 0;
      fpsLastTimeRef.current = now;
    }

    if (overflow && region && header) {
      await extra.submit(video, region, header, bytes => {
        if ((resetGenerationRef?.current ?? 0) === frameGeneration &&
            scanRegion?.monoHeader === header) {
          scanRegion.exposure.record(bytes);
          handleDecodedData(bytes);
        }
      });
      return;
    }
    const width = region?.w ?? video.videoWidth;
    const height = region?.h ?? video.videoHeight;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (overlay && (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight)) {
      overlay.width = video.videoWidth;
      overlay.height = video.videoHeight;
    }

    isProcessingFrameRef.current = true;

    const clearOverlay = () => {
      const overlayCtx = overlay?.getContext("2d");
      overlayCtx?.clearRect(0, 0, overlay?.width ?? 0, overlay?.height ?? 0);
    };

    if (useNativeDetector && barcodeDetectorRef.current) {
      try {
        const barcodes = await barcodeDetectorRef.current.detect(video);
        if ((resetGenerationRef?.current ?? frameGeneration) !== frameGeneration) {
          return;
        }

        if (barcodes.length > 0) {
          const qr: BarcodeDetectionResult = barcodes[0];
          const encoder = new TextEncoder();
          const binaryData = encoder.encode(qr.rawValue);

          if (overlay && qr.cornerPoints) {
            const overlayCtx = overlay.getContext("2d");
            if (overlayCtx) {
              overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
              overlayCtx.beginPath();
              overlayCtx.lineWidth = 4;
              overlayCtx.strokeStyle = "#00FF00";
              overlayCtx.moveTo(qr.cornerPoints[0].x, qr.cornerPoints[0].y);
              for (let index = 1; index < qr.cornerPoints.length; index += 1) {
                overlayCtx.lineTo(
                  qr.cornerPoints[index].x,
                  qr.cornerPoints[index].y
                );
              }
              overlayCtx.closePath();
              overlayCtx.stroke();
            }
          }

          handleDecodedData(binaryData);
        } else if (overlay) {
          clearOverlay();
        }
      } catch (error) {
        logger.error("BarcodeDetector error", { error: error instanceof Error ? error.message : String(error) });
      } finally {
        if ((resetGenerationRef?.current ?? frameGeneration) === frameGeneration) {
          isProcessingFrameRef.current = false;
        }
      }
      return;
    }

    try {
      const worker = scanWorkerRef.current;
      if (!worker) throw new Error("Scan worker unavailable");
      let grayscale: Uint8Array<ArrayBuffer> | undefined;
      // Periodically check the color strip again in case the first view was clipped.
      if (region && header && ++lumaCount.current % 48 !== 0) {
        grayscale = await copyLuma(video, region).catch(() => undefined);
        if ((resetGenerationRef?.current ?? 0) !== frameGeneration) return;
        if (worker !== scanWorkerRef.current || video !== videoRef.current) {
          isProcessingFrameRef.current = false;
          return;
        }
        if (!grayscale) lumaEnabled.current = false;
      }
      const request: ScanWorkerRequest = {
        type: "SCAN", width, height, tryHarder: scannerConfig.tryHarder,
      };
      let data: ArrayBuffer;
      if (grayscale) {
        request.grayscale = grayscale;
        data = grayscale.buffer;
      } else {
        if (region) {
          ctx.drawImage(video, region.x, region.y, width, height, 0, 0, width, height);
        } else {
          ctx.drawImage(video, 0, 0, width, height);
        }
        const buffer = ctx.getImageData(0, 0, width, height).data.buffer;
        if (!(buffer instanceof ArrayBuffer)) throw new Error('Camera buffer is not transferable');
        data = buffer;
        request.data = data;
      }
      const requestId = scanRequestIdRef ? ++scanRequestIdRef.current : undefined;
      if (region) {
        request.regionX = region.x;
        request.regionY = region.y;
      }
      if (requestId !== undefined) request.requestId = requestId;
      worker.postMessage(request, [data]);
    } catch (error) {
      if ((resetGenerationRef?.current ?? frameGeneration) === frameGeneration) {
        isProcessingFrameRef.current = false;
      }
      logger.warn("Camera frame could not be submitted", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

  }, [
    barcodeDetectorRef,
    canvasRef,
    extra,
    fpsFrameCountRef,
    fpsLastTimeRef,
    handleDecodedData,
    isProcessingFrameRef,
    isScanning,
    lastScanAtRef,
    overlayRef,
    resetGenerationRef,
    scanRegion,
    scanRequestIdRef,
    scanWorkerRef,
    scannerConfig.scanInterval,
    scannerConfig.tryHarder,
    setFps,
    useNativeDetector,
    videoRef,
  ]);

  useEffect(() => {
    const video = videoRef.current;
    if (hasCamera && isScanning && decoderInitialized && video?.requestVideoFrameCallback) {
      // A paused or sparse stream can deliver its last frame while the
      // worker is busy. Retry periodically even if no new callback arrives.
      let retry: number;
      const onFrame = () => {
        window.clearTimeout(retry);
        void tick();
        requestRef.current = video.requestVideoFrameCallback(onFrame);
        retry = window.setTimeout(() => {
          video.cancelVideoFrameCallback(requestRef.current);
          onFrame();
        }, 250);
      };
      onFrame();
      return () => {
        window.clearTimeout(retry);
        video.cancelVideoFrameCallback(requestRef.current);
      };
    }
    const loop = () => {
      void tick();
      requestRef.current = requestAnimationFrame(loop);
    };

    if (hasCamera && isScanning && decoderInitialized) {
      loop();
    }

    return () => cancelAnimationFrame(requestRef.current);
  }, [decoderInitialized, hasCamera, isScanning, requestRef, tick, videoRef]);

  return { tick };
}
