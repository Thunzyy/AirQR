import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScreenWakeLock } from "../../hooks/useScreenWakeLock";
import type { EncoderConfig } from "../../types";
import type { LiveReply } from "../../workers/liveQr.worker";
import { LiveQrClock } from "../../features/liveQrClock";
import { Button } from "../ui";

type Props = { file: File; config: EncoderConfig };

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
    function stop() {
      stopped = true;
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

  return (
    <dialog ref={dialog} onCancel={close} aria-label={t("encoder.live")}
      className="m-auto max-h-[98dvh] w-fit max-w-[98vw] rounded-2xl bg-[var(--airqr-control-surface)] p-3 text-[var(--airqr-text-primary)] backdrop:bg-black/80">
      <div ref={stage} className={fullscreen
        ? "flex h-dvh w-screen flex-col items-center justify-center gap-1 bg-black text-white"
        : "flex flex-col items-center"}>
        <div className="flex w-full items-center justify-between gap-4 pb-2 px-2 text-sm font-bold">
          <span className="max-w-[52vw] truncate">{file.name}</span>
          <span>{config.fps} FPS</span>
        </div>
        {!ready && !error && <p role="status">{t("encoder.livePreparing")}</p>}
        {error && <p role="alert">{t(error === "capacity" ? "encoder.liveCapacity" : "encoder.liveFailed")}</p>}
        <canvas ref={canvas} hidden={!ready || !!error} aria-label={t("encoder.live")}
          style={{
            width: fullscreen ? "min(94vw, 100dvh - 7rem)" : "min(90vw, 72dvh, 98dvh - 7.5rem)",
            height: "auto", imageRendering: "pixelated",
          }} />
        <div className="mt-3 flex flex-wrap justify-center gap-2">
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

export default function LiveQrControl({ file, config }: Props) {
  const { t } = useTranslation();
  const depth = config.liveLayers === 2 || config.liveLayers === 4 ? config.liveLayers : 3;
  const layers = config.liveColor === true ? depth : 1;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" fullWidth onClick={() => setOpen(true)}>
        {t("encoder.live")} · {layers === 1 ? t("encoder.liveMono") :
          t("encoder.liveColors", { count: 1 << layers })}
      </Button>
      {open && <LiveView file={file} config={config} layers={layers} close={() => setOpen(false)} />}
    </div>
  );
}
