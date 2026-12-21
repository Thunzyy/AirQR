import scanWorkerUrl from "../workers/scan.worker.ts?worker&url";
import { createLogger } from "../utils/logger";
import {
  normalizeScanWorkerMessage,
  type ScanWorkerRequest,
  type ScanWorkerResponse,
} from "../workers/scanWorkerMessages";

const logger = createLogger("services:scanManager");

export type ScanWorkerInitOptions = {
  warmup?: boolean;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 12000;
let generation = 0;

let workerInstance: Worker | null = null;
let initPromise: Promise<Worker> | null = null;
let warmupPromise: Promise<void> | null = null;
let warmupDone = false;

function createWorker(retry: boolean) {
  const url = new URL(scanWorkerUrl, document.baseURI);
  if (retry && url.protocol.startsWith("http")) url.searchParams.set("retry", String(Date.now()));
  return new Worker(url, { type: "module" });
}

const waitForWorkerMessage = (
  worker: Worker,
  types: readonly ScanWorkerResponse["type"][],
  timeoutMs: number,
): Promise<ScanWorkerResponse | null> =>
  new Promise((resolve, reject) => {
    if (timeoutMs <= 0) {
      resolve(null);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error("Scan worker warmup timed out"));
    }, timeoutMs);

    const handleMessage = (event: MessageEvent) => {
      const payload = normalizeScanWorkerMessage(event.data);
      if (!payload || !types.includes(payload.type)) {
        return;
      }
      cleanup();
      resolve(payload);
    };

    const handleError = (event: ErrorEvent) => {
      cleanup();
      reject(
        event.error instanceof Error ? event.error : new Error(event.message),
      );
    };

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
  });

export const getScanWorker = (): Worker | null => workerInstance;

export const warmupScanWorker = async (
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<void> => {
  if (warmupDone) return;
  if (!workerInstance) {
    throw new Error("Scan worker not initialized");
  }
  const worker = workerInstance;
  if (warmupPromise) {
    return warmupPromise;
  }

  warmupPromise = (async () => {
    const request: ScanWorkerRequest = { type: "WARMUP" };
    worker.postMessage(request);
    const response = await waitForWorkerMessage(
      worker,
      ["WARMUP_COMPLETE", "WARMUP_ERROR"],
      timeoutMs,
    );
    if (response?.type === "WARMUP_ERROR") {
      throw new Error(response.error || "Warmup failed");
    }
    if (workerInstance !== worker) throw new Error("Scan worker stopped during warmup");
    warmupDone = true;
  })();

  try {
    await warmupPromise;
  } finally {
    if (workerInstance === worker) warmupPromise = null;
  }
};

export const initScanWorker = async (
  options: ScanWorkerInitOptions = {},
): Promise<Worker> => {
  // Concurrent mounts must await the same warmup. A constructed Worker
  // can still fail while loading its script or the ZXing module.
  if (initPromise) return initPromise;
  if (workerInstance) return workerInstance;
  const started = generation;
  initPromise = (async () => {
    for (let attempt = 0; ; attempt++) {
      if (started !== generation) throw new Error("Scan worker initialization cancelled");
      const worker = createWorker(attempt > 0);
      workerInstance = worker;
      try {
        if (options.warmup !== false) await warmupScanWorker(options.timeoutMs);
        return worker;
      } catch (error) {
        if (workerInstance !== worker) throw error;
        worker.terminate();
        workerInstance = null;
        warmupDone = false;
        if (attempt >= 1) throw error;
        logger.warn("Retrying scan worker startup", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  })();

  try {
    return await initPromise;
  } finally {
    if (generation === started) initPromise = null;
  }
};

export const terminateScanWorker = (): void => {
  generation++;
  initPromise = null;
  if (!workerInstance) return;
  try {
    const request: ScanWorkerRequest = { type: "TERMINATE" };
    workerInstance.postMessage(request);
  } catch {
    // Ignore errors during teardown.
  }
  workerInstance.terminate();
  workerInstance = null;
  warmupPromise = null;
  warmupDone = false;
};
