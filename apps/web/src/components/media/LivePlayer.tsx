import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { liveQrCanvas } from "../../features/liveQrCanvas";
import { LiveQrClock } from "../../features/liveQrClock";
import type { EncoderConfig } from "../../types";
import { qrLayers } from "../../workers/livePalette";
import type { LiveReply } from "../../workers/liveQr.worker";

export type LiveSession = { file: File; config: EncoderConfig };

// Keep unscaled modules only. Even at 213 x 213 the window stays below 23 MiB.
export const LIVE_HISTORY = 128;

type Props = {
  session: LiveSession;
  scale: number;
  isPlaying: boolean;
  playbackFps: number;
  seekFrame: number | null;
  onLoad: (dimensions: { width: number; height: number }) => void;
  onMinimum: (frames: number) => void;
  onFrameChange: (index: number, total: number) => void;
};

export default function LivePlayer(props: Props) {
  const { t } = useTranslation();
  const { session, scale } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const controls = useRef(props);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const [error, setError] = useState<"capacity" | "failed">();
  useLayoutEffect(() => { controls.current = props; });

  useEffect(() => {
    const { file, config } = session;
    const renderer = liveQrCanvas(canvas.current!);
    const worker = new Worker(new URL("../../workers/liveQr.worker.ts", import.meta.url), { type: "module" });
    const clock = new LiveQrClock(config.fps);
    const queue: ImageData[] = [];
    const history: ImageData[] = [];
    let pending = 1;
    let request = 0;
    let cursor = -1;
    let total = 0;
    let width = 0;
    let stopped = false;

    function stop() {
      stopped = true;
      renderer?.disconnect();
      cancelAnimationFrame(request);
      worker.terminate();
    }

    function tick(time: number) {
      const { playbackFps, isPlaying, seekFrame, onLoad, onFrameChange } = controls.current;
      clock.setFps(playbackFps);
      const target = seekFrame === null ? cursor + 1 : Math.max(seekFrame, total - LIVE_HISTORY);
      const available = target < total || queue.length > 0;
      const due = clock.tick(time, available, !isPlaying || document.hidden);
      if (due || (available && (seekFrame !== null || !total))) {
        // A step past the newest frame consumes just one queued symbol.
        if (target === total) {
          history[total % LIVE_HISTORY] = queue.shift()!;
          total++;
        }
        cursor = target;
        const image = history[cursor % LIVE_HISTORY];
        renderer!.draw(image);
        if (width !== image.width) {
          width = image.width;
          const size = { width, height: image.height };
          setDimensions(size);
          onLoad(size);
        }
        onFrameChange(cursor, total);
        const ahead = Math.min(6, Math.max(2, Math.ceil(playbackFps / 6)));
        while (pending + queue.length < ahead) {
          worker.postMessage({ fps: playbackFps });
          pending++;
        }
      }
      request = requestAnimationFrame(tick);
    }

    worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
      if (stopped) return;
      if (data === "failed" || data === "capacity" || !renderer) {
        stop();
        setError(data === "capacity" ? "capacity" : "failed");
      } else if ("minFrames" in data) {
        controls.current.onMinimum(data.minFrames);
      } else {
        pending--;
        queue.push(data);
        if (!total && queue.length === 1) tick(performance.now());
      }
    };
    worker.onerror = () => { stop(); setError("failed"); };
    worker.postMessage({ file, config, layers: qrLayers(config) });
    return stop;
  }, [session]);

  return (
    <>
      {!dimensions && !error && <p role="status">{t("encoder.livePreparing")}</p>}
      {error && <p role="alert">{t(error === "capacity" ? "encoder.liveCapacity" : "encoder.liveFailed")}</p>}
      <canvas ref={canvas} hidden={!dimensions || !!error} aria-label={t("encoder.live")}
        className="m-auto max-w-none shrink-0 shadow-2xl"
        style={{ width: dimensions && dimensions.width * scale, height: "auto", imageRendering: "pixelated" }} />
    </>
  );
}
