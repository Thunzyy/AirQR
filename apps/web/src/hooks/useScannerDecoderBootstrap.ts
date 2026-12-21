import type { WireValue } from "../parse/wire";
import type { ScanRegion } from "../features/scanner/scanRegion";
import { useEffect, useState, type MutableRefObject, type RefObject } from "react";

import init, {
  decode_normal_packet,
  decode_streaming_packet,
  init_normal_decoder,
  init_streaming_decoder,
} from "../wasm/airqrCoreTyped";
import { getIncompleteScanById } from "../services/historyDB";
import { visitScanSessionPacketPages } from "../services/scanSessionDB";
import { initScanWorker, terminateScanWorker } from "../services/scanWorkerManager";
import { getLegacyIncompleteScanPackets } from "../utils/incompleteSync";
import { createLogger } from "../utils/logger";
import { normalizeScanWorkerMessage, type ScanWorkerScanResultMessage } from "../workers/scanWorkerMessages";
import type { BarcodeDetectorLike } from "../features/scanner/barcodeDetector";
import type { ResumeAuthority } from "../types";

const logger = createLogger("hooks:useScannerDecoderBootstrap");

type UseScannerDecoderBootstrapArgs = {
  barcodeDetectorRef: MutableRefObject<BarcodeDetectorLike | null>;
  handleDecodedData: (binaryData: Uint8Array) => void;
  onRead?: (message: ScanWorkerScanResultMessage, raw: WireValue) => void;
  isProcessingFrameRef: MutableRefObject<boolean>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  packetIndexRef: MutableRefObject<number>;
  resumeAuthority?: ResumeAuthority | null;
  resumeMode: boolean;
  resumeSessionId?: string;
  scanRegion?: ScanRegion;
  scanRequestIdRef?: MutableRefObject<number>;
  scanWorkerRef: MutableRefObject<Worker | null>;
  setDecoderInitialized: (ready: boolean) => void;
  setStatus: (status: string) => void;
  setUseNativeDetector: (enabled: boolean) => void;
  storedPackets: Uint8Array[];
  t: (key: string) => string;
};

function toPacketBytes(payload: ArrayBuffer | Uint8Array): Uint8Array {
  if (ArrayBuffer.isView(payload)) {
    return new Uint8Array(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength
    );
  }
  return new Uint8Array(payload);
}

export function useScannerDecoderBootstrap({
  barcodeDetectorRef,
  handleDecodedData,
  onRead,
  isProcessingFrameRef,
  overlayRef,
  packetIndexRef,
  resumeAuthority,
  resumeMode,
  resumeSessionId,
  scanRegion,
  scanRequestIdRef,
  scanWorkerRef,
  setDecoderInitialized,
  setStatus,
  setUseNativeDetector,
  storedPackets,
  t,
}: UseScannerDecoderBootstrapArgs) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let isMounted = true;
    let workerFailed = false;

    const restoreDecoderPacket = (packet: Uint8Array) => {
      const isStreaming =
        packet.length >= 31 && (packet[0] === 1 || packet[0] === 2);
      if (isStreaming) {
        decode_streaming_packet(packet);
      } else {
        decode_normal_packet(packet);
      }
    };

    const setupDecoder = async () => {
      try {
        await init();
        if (!isMounted) return;

        init_streaming_decoder();
        init_normal_decoder();

        const shouldRestoreLocalPackets = resumeAuthority !== "server";
        let resumePackets = shouldRestoreLocalPackets ? storedPackets : [];
        let restoredPacketCount = 0;

        if (
          resumeMode &&
          shouldRestoreLocalPackets &&
          resumePackets.length === 0 &&
          resumeSessionId
        ) {
          const packetSummary = await visitScanSessionPacketPages(
            resumeSessionId,
            (page) => {
              for (const packet of page.packets) {
                try {
                  restoreDecoderPacket(packet);
                  restoredPacketCount += 1;
                } catch (err) {
                  logger.error("Error restoring packet page entry", {
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              }
            }
          );
          if (!isMounted) return;

          if (packetSummary.packetCount === 0) {
            const storedScan = await getIncompleteScanById(resumeSessionId);
            if (!isMounted) return;
            resumePackets = getLegacyIncompleteScanPackets(storedScan);
          } else {
            logger.info("Loaded resume packet pages from IndexedDB", {
              pageCount: packetSummary.pageCount,
              packetCount: packetSummary.packetCount,
              sessionId: resumeSessionId,
            });
          }

          if (resumePackets.length > 0) {
            logger.info("Loaded resume packets from IndexedDB", {
              packetCount: resumePackets.length,
              sessionId: resumeSessionId,
            });
          }
        }

        if (resumeMode && resumePackets.length > 0) {
          logger.info("Restoring session from previous scan", {
            packetCount: resumePackets.length,
            sessionId: resumeSessionId,
          });
          for (const packet of resumePackets) {
            try {
              restoreDecoderPacket(packet);
              restoredPacketCount += 1;
            } catch (err) {
              logger.error("Error restoring packet", { error: err instanceof Error ? err.message : String(err) });
            }
          }
        }

        if (resumeMode && restoredPacketCount > 0) {
          packetIndexRef.current = restoredPacketCount;
          logger.info("WASM state restored", {
            packetCount: restoredPacketCount,
            sessionId: resumeSessionId,
          });
        } else if (resumeMode && storedPackets.length === 0) {
          logger.warn(
            "Resume started without stored packets; decoder restored to empty state",
            {
              sessionId: resumeSessionId,
            }
          );
        }

        if (!isMounted) return;
        if (workerFailed) return;
        setDecoderInitialized(true);
        setStatus(
          resumeMode ? t("scanner.resumingScan") : t("scanner.readyToScan")
        );
      } catch (err) {
        if (!isMounted) return;
        setFailed(true);
        logger.error("Failed to init decoder", { error: err instanceof Error ? err.message : String(err) });
        setStatus(t("scanner.decoderError"));
      }
    };

    const setupBarcodeDetector = () => {
      barcodeDetectorRef.current = null;
      setUseNativeDetector(false);

      if ("BarcodeDetector" in window) {
        logger.info(
          "BarcodeDetector available but disabled because AirQR QR payloads are binary; using zxing-wasm worker"
        );
      } else {
        logger.info("BarcodeDetector not available, using zxing-wasm worker");
      }
    };

    const showWorkerFailure = () => {
      if (!isMounted) return;
      workerFailed = true;
      setFailed(true);
      scanWorkerRef.current = null;
      isProcessingFrameRef.current = false;
      setDecoderInitialized(false);
      setStatus(t("scanner.decoderError"));
    };

    const setupScanWorker = async () => {
      try {
        const worker = await initScanWorker({ warmup: true });
        if (!isMounted) return;
        scanWorkerRef.current = worker;

        worker.onmessage = (event: MessageEvent) => {
          const message = normalizeScanWorkerMessage(event.data);
          if (!message) {
            isProcessingFrameRef.current = false;
            return;
          }

          if (message.type === "WORKER_READY") {
            logger.debug("zxing-wasm worker ready");
            return;
          }

          if (message.type === "WARMUP_ERROR") {
            logger.error("Scan worker error", { error: message.error });
            isProcessingFrameRef.current = false;
            return;
          }

          if (message.type !== "SCAN_RESULT") {
            isProcessingFrameRef.current = false;
            return;
          }

          if (
            scanRequestIdRef &&
            scanRequestIdRef.current > 0 &&
            message.requestId !== scanRequestIdRef.current
          ) {
            // A result from before reset must not unlock the new request or
            // erase its overlay. Only the matching result owns that state.
            return;
          }

          try {
            const location = scanRegion ? scanRegion.accept(message) : message.location;
            const overlay = overlayRef.current;
            const ctx = overlay?.getContext("2d");
            if (overlay && ctx) {
              ctx.clearRect(0, 0, overlay.width, overlay.height);

              if (message.found && location) {
                ctx.beginPath();
                ctx.lineWidth = 4;
                ctx.strokeStyle = "#00FF00";
                ctx.moveTo(location.topLeftCorner.x, location.topLeftCorner.y);
                ctx.lineTo(location.topRightCorner.x, location.topRightCorner.y);
                ctx.lineTo(
                  location.bottomRightCorner.x,
                  location.bottomRightCorner.y
                );
                ctx.lineTo(
                  location.bottomLeftCorner.x,
                  location.bottomLeftCorner.y
                );
                ctx.lineTo(location.topLeftCorner.x, location.topLeftCorner.y);
                ctx.stroke();
              }
            }

            if (message.found && message.binaryData) {
              onRead?.(message, event.data);
              handleDecodedData(toPacketBytes(message.binaryData));
              for (const packet of message.extraPackets ?? []) {
                handleDecodedData(toPacketBytes(packet));
              }
            }
          } catch (error) {
            logger.warn("Decoded packet could not be processed", {
              error: error instanceof Error ? error.message : String(error),
            });
          } finally {
            if (!scanRequestIdRef || scanRequestIdRef.current === 0 ||
                message.requestId === scanRequestIdRef.current) {
              isProcessingFrameRef.current = false;
            }
          }
        };

        worker.onerror = (err) => {
          if (!isMounted || scanWorkerRef.current !== worker) return;
          terminateScanWorker();
          showWorkerFailure();
          logger.error("Scan worker fatal error", { error: err instanceof Error ? err.message : String(err) });
        };
      } catch (err) {
        showWorkerFailure();
        logger.error("Failed to initialize scan worker", { error: err instanceof Error ? err.message : String(err) });
      }
    };

    void setupDecoder();
    setupBarcodeDetector();
    void setupScanWorker();

    return () => {
      isMounted = false;
      if (scanWorkerRef.current) {
        scanWorkerRef.current.onmessage = null;
        scanWorkerRef.current.onerror = null;
      }
      scanWorkerRef.current = null;
    };
    // Only restart on explicit reset after a startup failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Camera readiness updates the same status label asynchronously. Keep
  // a fatal startup error visible until the user restarts the decoder.
  return failed ? () => {
    setFailed(false);
    setAttempt(value => value + 1);
  } : undefined;
}
