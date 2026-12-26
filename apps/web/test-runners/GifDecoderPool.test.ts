import { afterEach, describe, expect, it, vi } from "vitest";
import { GifDecoderPool } from "@web/workers/gif-decoder-pool";
import type { GifDecoderWorkerRequest } from "@web/workers/gifDecoderWorkerMessages";

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage?: (event: MessageEvent) => void;
  current!: GifDecoderWorkerRequest;
  terminate = vi.fn();

  constructor() {
    TestWorker.instances.push(this);
  }

  postMessage(message: GifDecoderWorkerRequest, transfer: Transferable[]) {
    this.current = structuredClone(message, { transfer });
  }

  finish() {
    this.onmessage?.(new MessageEvent("message", { data: {
      type: "DECODE_FRAME_RESULT",
      payload: { frameId: this.current.payload.frameId, found: false, decodeTimeMs: 1 },
    } }));
  }
}

function frame() {
  return { width: 1, height: 1, data: new Uint8ClampedArray([10, 20, 30, 255]), colorSpace: "srgb" } as const;
}

describe("GIF decoder workers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestWorker.instances.length = 0;
  });

  it("allocates workers only for concurrent frames and reuses them up to the cap", async () => {
    vi.stubGlobal("Worker", TestWorker);
    const pool = new GifDecoderPool(2);
    const workers = TestWorker.instances;
    expect(workers).toHaveLength(0);
    const first = pool.decodeFrame(0, frame());
    expect(workers).toHaveLength(1);
    workers[0].finish();
    await first;

    const batch = pool.decodeFrames([frame(), frame(), frame()]);
    expect(workers).toHaveLength(2);
    workers[1].finish();
    expect(workers[1].current.payload.frameId).toBe(2);
    workers[1].finish();
    workers[0].finish();
    expect((await batch).map(result => result.frameId)).toEqual([0, 1, 2]);
    pool.terminate();
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("transfers owned snapshots on dispatch and leaves borrowed pixels intact", async () => {
    vi.stubGlobal("Worker", TestWorker);
    const pool = new GifDecoderPool(1);
    const borrowed = frame();
    const owned = frame();
    const first = pool.decodeFrame(0, borrowed);
    const queued = pool.decodeFrame(1, owned, { transfer: true });
    const [worker] = TestWorker.instances;
    expect(borrowed.data.byteLength).toBe(4);
    expect(owned.data.byteLength).toBe(4);
    worker.finish();
    expect(owned.data.byteLength).toBe(0);
    expect(worker.current.payload).toMatchObject({ width: 1, height: 1, frameId: 1 });
    expect(Array.from(worker.current.payload.pixels)).toEqual([10, 20, 30, 255]);
    worker.finish();
    await Promise.all([first, queued]);
    pool.terminate();
  });
});
