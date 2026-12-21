import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeScanWorkerMessage } from "@web/workers/scanWorkerMessages";
import { PreviewStats, previewStatsToken } from "@web/features/scanner/previewStats";

function packet(id: number) {
  const data = new Uint8Array(10);
  data[9] = id;
  return data;
}

describe("opt-in preview scan stats", () => {
  afterEach(() => {
    document.querySelector('meta[name="airqr-stats"]')?.remove();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  it("only sends on the preview scanner with an explicit stats query", async () => {
    const stats = new PreviewStats();
    stats.record({ type: "SCAN_RESULT", found: true, binaryData: packet(1) });
    const post = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", post);
    window.history.replaceState(null, "", "/scanner?stats=1");
    expect(await stats.send(30000, 2)).toBe(false);
    document.head.insertAdjacentHTML("beforeend", '<meta name="airqr-stats" content="test">');
    for (const url of ["/scanner", "/scanner?stats=0", "/?stats=1"]) {
      window.history.replaceState(null, "", url);
      expect(previewStatsToken()).toBeUndefined();
      expect(await stats.send(30000, 2)).toBe(false);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps per-layer results without retaining swatches or reference data", () => {
    const message = normalizeScanWorkerMessage({
      type: "SCAN_RESULT", found: true, binaryData: packet(1), extraPackets: [packet(3)],
      location: {
        topLeftCorner: { x: 10, y: 30 }, topRightCorner: { x: 526, y: 30 },
        bottomLeftCorner: { x: 10, y: 546 }, bottomRightCorner: { x: 526, y: 546 },
      },
      calibration: {
        status: "matched", layers: 3, palette: { rgb: [100, 150, 200] },
        grid: { size: 129, gain: 0.41, planes: [
          { outcome: "base" }, { outcome: "checksum" }, { outcome: "accepted" },
        ] },
      },
    });
    if (message?.type !== "SCAN_RESULT") throw Error("missing read");
    expect(message.calibration).toEqual({ status: "matched", layers: 3,
      optical: { modules: 129, gain: 0.41, outcomes: ["checksum", "accepted"] } });
    const stats = new PreviewStats();
    stats.record(message);
    expect(stats.summary()).toMatchObject({
      threeLayers: 1, accepted2: 0, accepted3: 1, checksum2: 1, checksum3: 0,
      pixelsPerModule100: 400, gain100: 41, primary: 1, extra: 1,
    });
  });

  it("deduplicates symbols across exposures and reports only totals once", async () => {
    window.history.replaceState(null, "", "/scanner?stats=1");
    document.head.insertAdjacentHTML("beforeend", '<meta name="airqr-stats" content="test">');
    const post = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", post);
    const stats = new PreviewStats();
    for (const extraPackets of [[packet(2)], [packet(2), packet(3)]]) {
      stats.record({ type: "SCAN_RESULT", found: true, binaryData: packet(1),
        extraPackets, calibration: { status: "matched", layers: 3 } });
    }
    expect(await stats.send(30000, 1.234)).toBe(true);
    await stats.send(30000, 1.234);
    expect(post).toHaveBeenCalledTimes(1);
    const [url, options] = post.mock.calls[0];
    expect(url).toBe(window.location.origin + "/api/scan-stats");
    expect(options?.credentials).toBe("omit");
    expect(JSON.parse(String(options?.body))).toEqual({
      reads: 2, matched: 2, maxPackets: 3, primary: 1, extra: 2, size: 30000, ms: 1234,
      threeLayers: 0, accepted2: 0, accepted3: 0, checksum2: 0, checksum3: 0,
      pixelsPerModule100: 0, gain100: 0,
    });
  });
});
