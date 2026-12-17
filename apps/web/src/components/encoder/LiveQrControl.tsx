import { useEffect, useRef, useState } from "react";
import { qrLayers } from "../../workers/livePalette";
import { useTranslation } from "react-i18next";
import { useScreenWakeLock } from "../../hooks/useScreenWakeLock";
import type { EncoderConfig } from "../../types";
import type { LiveReply } from "../../workers/liveQr.worker";
import { LiveQrClock } from "../../features/liveQrClock";
import { liveQrCanvas } from "../../features/liveQrCanvas";
import { FpsStepper, FullscreenToggle, PlaybackToggle } from "../media/PlaybackControls";
import { Button } from "../ui";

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
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const [playing, setPlaying] = useState(true);
  const [clock] = useState(() => new LiveQrClock(config.fps));
  const fps = useRef(config.fps);
  const [fpsInput, setFpsInput] = useState(String(config.fps));
  const [ready, setReady] = useState(false);
  const [layout, setLayout] = useState<ReturnType<typeof denseLayout>>();
  const [error, setError] = useState<"capacity" | "failed" | null>(null);
  useScreenWakeLock(playing && !error);

  function changeFps(value: string) {
    if (!value) {
      setFpsInput("");
      return;
    }
    fps.current = Math.max(1, Math.min(60, Math.round(Number(value))));
    clock.setFps(fps.current);
    setFpsInput(String(fps.current));
  }

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  function toggleFullscreen() {
    const panel = stage.current;
    if (!panel) return;
    if (document.fullscreenElement === panel) {
      void document.exitFullscreen();
    } else if (fullscreen || !document.fullscreenEnabled) {
      setFullscreen(!fullscreen);
    } else {
      void panel.requestFullscreen().catch(() => setFullscreen(true));
    }
  }

  useEffect(() => {
    const modal = dialog.current!;
    const surface = canvas.current!;
    modal.showModal();
    const worker = new Worker(new URL("../../workers/liveQr.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ file, config, layers });
    const renderer = liveQrCanvas(surface);
    const queue: ImageData[] = [];
    let pending = 1;
    let request = 0;
    let modules = 0;
    let stopped = false;
    function resize() {
      if (modules && layers === 1) setLayout(denseLayout(modules));
    }
    window.addEventListener("resize", resize);
    function stop() {
      stopped = true;
      renderer?.disconnect();
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(request);
      worker.terminate();
    }
    function tick(time: number) {
      if (clock.tick(time, queue.length > 0, paused.current || document.hidden)) {
        const image = queue.shift()!;
        renderer!.draw(image);
        if (modules !== image.width) {
          modules = image.width;
          resize();
          setReady(true);
        }
        // Adapt look-ahead without dropping packets or restarting the encoder.
        const ahead = Math.min(6, Math.max(2, Math.ceil(fps.current / 6)));
        while (pending + queue.length < ahead) {
          worker.postMessage({ fps: fps.current });
          pending++;
        }
      }
      request = requestAnimationFrame(tick);
    }
    worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
      if (stopped) return;
      if (!(data instanceof ImageData) || !renderer) {
        stop();
        setError(data === "capacity" ? "capacity" : "failed");
        return;
      }
      pending--;
      queue.push(data);
      if (!modules && queue.length === 1) tick(performance.now());
    };
    worker.onerror = () => { stop(); setError("failed"); };
    return () => { stop(); modal.close(); };
  }, [file, config, layers, clock]);

  const compact = !fullscreen && layout?.compact;
  const heading = (
    <div className={`min-w-0 truncate px-2 text-sm font-bold ${compact ? "flex-1" : "w-full max-w-[90vw] pb-2"}`}>
      {file.name}
    </div>
  );
  return (
    <dialog ref={dialog} onCancel={event => {
      if (!fullscreen) return close();
      event.preventDefault();
      toggleFullscreen();
    }} aria-label={t("encoder.live")}
      className={fullscreen ? "m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0" :
        "m-auto max-h-[98dvh] w-fit max-w-[98vw] rounded-2xl bg-[var(--airqr-control-surface)] p-3 text-[var(--airqr-text-primary)] backdrop:bg-black/80"}>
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
        <div className={`flex items-center justify-center gap-1 sm:gap-2 ${compact ? "mt-1 w-full" : "mt-3 flex-wrap"}`}>
          {compact && heading}
          {!error && <>
            <PlaybackToggle playing={playing} disabled={!ready}
              label={t(playing ? "encoder.livePause" : "encoder.liveResume")}
              onClick={() => {
                paused.current = !paused.current;
                setPlaying(!paused.current);
              }} />
            <div className="rounded-full bg-[var(--airqr-nav-active)] p-0.5">
              <FpsStepper inline value={fpsInput} onChange={changeFps}
                onStep={delta => changeFps(String(fps.current + delta))}
                onBlur={() => setFpsInput(String(fps.current))} />
            </div>
          </>}
          <FullscreenToggle fullscreen={fullscreen} onClick={toggleFullscreen}
            label={t(fullscreen ? "encoder.liveExitFullscreen" : "encoder.liveFullscreen")}
            className="flex size-10 items-center justify-center" />
          <Button size="sm" className="min-h-10" onClick={close}>{t("encoder.liveStop")}</Button>
        </div>
      </div>
    </dialog>
  );
}

type LiveQrControlProps = {
  file: File | null;
  config: EncoderConfig;
};

export default function LiveQrControl({ file, config }: LiveQrControlProps) {
  const { t } = useTranslation();
  const layers = qrLayers(config);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="lg" fullWidth disabled={!file} onClick={() => setOpen(true)}
        className="airqr-generate-button shadow-none disabled:shadow-none">
        {t("encoder.live")}
      </Button>
      {open && file && <LiveView file={file} config={config} layers={layers} close={() => setOpen(false)} />}
    </>
  );
}
