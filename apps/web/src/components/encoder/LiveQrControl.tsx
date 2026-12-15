import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScreenWakeLock } from "../../hooks/useScreenWakeLock";
import type { EncoderConfig } from "../../types";
import type { LiveReply } from "../../workers/liveQr.worker";
import { LiveQrClock } from "../../features/liveQrClock";
import { Button } from "../ui";
import LiveColorSettings from "./LiveColorSettings";

type Props = { file: File; config: EncoderConfig };

// On a short desktop window, keep three physical pixels per module if the
// controls fit beside the filename. Never shrink a larger QR to reach this.
function denseLayout(modules: number) {
  const width = Math.ceil(3 * modules / window.devicePixelRatio);
  const height = window.innerHeight;
  if (width < 560 || width > window.innerWidth * 0.9 ||
      width <= height * 0.72 || width > height * 0.98 - 80) return;
  return { width, compact: width > height * 0.98 - 120 };
}

function LiveView({ file, config, layers, close }: Props & { layers: number; close: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [canExpand, setCanExpand] = useState(() => document.fullscreenEnabled);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState(false);
  const [layout, setLayout] = useState<ReturnType<typeof denseLayout>>();
  const [error, setError] = useState<"capacity" | "failed" | null>(null);
  useScreenWakeLock(playing && !error);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  function toggleFullscreen() {
    const panel = stage.current;
    if (!panel) return;
    const change = document.fullscreenElement === panel ? document.exitFullscreen() : panel.requestFullscreen();
    void change.catch(() => setCanExpand(false));
  }

  useEffect(() => {
    const modal = dialog.current!;
    const surface = canvas.current!;
    modal.showModal();
    const worker = new Worker(new URL("../../workers/liveQr.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ file, config, layers });
    const context = surface.getContext("2d", { alpha: false, desynchronized: true });
    const queue: ImageData[] = [];
    // Fill the look-ahead queue only after the first symbol has been drawn.
    const ahead = Math.min(6, Math.max(2, Math.ceil(config.fps / 6)));
    let request = 0;
    const clock = new LiveQrClock(config.fps);
    let started = false;
    let stopped = false;
    function resize() {
      if (started && layers === 1) setLayout(denseLayout(surface.width));
    }
    window.addEventListener("resize", resize);
    function stop() {
      stopped = true;
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(request);
      worker.terminate();
    }
    function tick(time: number) {
      if (clock.tick(time, queue.length > 0, paused.current || document.hidden)) {
        const image = queue.shift()!;
        if (surface.width !== image.width || surface.height !== image.height) {
          surface.width = image.width;
          surface.height = image.height;
        }
        context!.putImageData(image, 0, 0);
        if (!started) {
          started = true;
          resize();
          setReady(true);
          for (let i = 1; i < ahead; ++i) worker.postMessage("next");
        }
        worker.postMessage("next");
      }
      request = requestAnimationFrame(tick);
    }
    worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
      if (stopped) return;
      if (!(data instanceof ImageData) || !context) {
        stop();
        setError(data === "capacity" ? "capacity" : "failed");
        return;
      }
      queue.push(data);
      if (!started && queue.length === 1) tick(performance.now());
    };
    worker.onerror = () => { stop(); setError("failed"); };
    return () => { stop(); modal.close(); };
  }, [file, config, layers]);

  const compact = !fullscreen && layout?.compact;
  const heading = (
    <div className={`flex min-w-0 items-center justify-between gap-4 px-2 text-sm font-bold ${compact ? "flex-1" : "w-full pb-2"}`}>
      <span className="max-w-[52vw] truncate">{file.name}</span>
      <span className="whitespace-nowrap">{config.fps} FPS</span>
    </div>
  );
  return (
    <dialog ref={dialog} onCancel={close} aria-label={t("encoder.live")}
      className="m-auto max-h-[98dvh] w-fit max-w-[98vw] rounded-2xl bg-[var(--airqr-control-surface)] p-3 text-[var(--airqr-text-primary)] backdrop:bg-black/80">
      <div ref={stage} className={fullscreen
        ? "flex h-dvh w-screen flex-col items-center justify-center gap-1 bg-black text-white"
        : "flex flex-col items-center"}>
        {!compact && heading}
        {!ready && !error && <p role="status">{t("encoder.livePreparing")}</p>}
        {error && <p role="alert">{t(error === "capacity" ? "encoder.liveCapacity" : "encoder.liveFailed")}</p>}
        <canvas ref={canvas} hidden={!ready || !!error} aria-label={t("encoder.live")}
          style={{
            width: fullscreen ? "min(94vw, 100dvh - 7rem)" : layout?.width ?? "min(90vw, 72dvh, 98dvh - 7.5rem)",
            height: "auto", imageRendering: "pixelated",
          }} />
        <div className={`flex items-center justify-center gap-2 ${compact ? "mt-1 w-full" : "mt-3 flex-wrap"}`}>
          {compact && heading}
          {!error && <Button variant="secondary" disabled={!ready} onClick={() => {
            paused.current = !paused.current;
            setPlaying(!paused.current);
          }}>{t(playing ? "encoder.livePause" : "encoder.liveResume")}</Button>}
          {canExpand && <Button variant="secondary" onClick={toggleFullscreen}>
            {t(fullscreen ? "encoder.liveExitFullscreen" : "encoder.liveFullscreen")}
          </Button>}
          <Button onClick={close}>{t("encoder.liveStop")}</Button>
        </div>
      </div>
    </dialog>
  );
}

type LiveQrControlProps = {
  file: File | null;
  config: EncoderConfig;
  onConfigChange: (updates: Partial<EncoderConfig>) => void;
};

export default function LiveQrControl({ file, config, onConfigChange }: LiveQrControlProps) {
  const { t } = useTranslation();
  const depth = config.liveLayers === 2 || config.liveLayers === 4 ? config.liveLayers : 3;
  const layers = config.liveColor === true ? depth : 1;
  const [open, setOpen] = useState(false);
  return (
    <div className="airqr-liquid-card grid gap-3 rounded-[34px] p-4 md:grid-cols-2 md:items-center md:gap-8 md:pl-6">
      <LiveColorSettings config={config} onConfigChange={onConfigChange} />
      <Button variant="secondary" fullWidth disabled={!file} onClick={() => setOpen(true)}>
        {t("encoder.live")} · {layers === 1 ? t("encoder.liveMono") :
          t("encoder.liveColors", { count: 1 << layers })}
      </Button>
      {open && file && <LiveView file={file} config={config} layers={layers} close={() => setOpen(false)} />}
    </div>
  );
}
