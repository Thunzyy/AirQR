import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScreenWakeLock } from "../../hooks/useScreenWakeLock";
import type { EncoderConfig } from "../../types";
import type { LiveReply } from "../../workers/liveQr.worker";
import { Button } from "../ui";

type Props = { file: File; config: EncoderConfig };

function LiveView({ file, config, layers, close }: Props & { layers: number; close: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<"capacity" | "failed" | null>(null);
  useScreenWakeLock(playing && !error);

  useEffect(() => {
    const modal = dialog.current!;
    const surface = canvas.current!;
    modal.showModal();
    const context = surface.getContext("2d");
    const worker = new Worker(new URL("../../workers/liveQr.worker.ts", import.meta.url), { type: "module" });
    const queue: ImageData[] = [];
    let request = 0;
    let last = 0;
    let started = false;
    const interval = 1000 / Math.max(1, Math.min(60, config.fps));
    function stop() {
      cancelAnimationFrame(request);
      worker.terminate();
    }
    function tick(time: number) {
      if (paused.current || document.hidden) {
        last = time;
      } else if (queue.length && (!last || time - last + 1e-6 >= interval)) {
        const image = queue.shift()!;
        if (surface.width !== image.width || surface.height !== image.height) {
          surface.width = image.width;
          surface.height = image.height;
        }
        context!.putImageData(image, 0, 0);
        if (!started) {
          started = true;
          setReady(true);
        }
        last = last && time - last < interval * 2 ? last + interval : time;
        worker.postMessage("next");
      }
      request = requestAnimationFrame(tick);
    }
    worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
      if (!(data instanceof ImageData) || !context) {
        stop();
        setError(data === "capacity" ? "capacity" : "failed");
        return;
      }
      queue.push(data);
      if (!request) {
        worker.postMessage("next");
        worker.postMessage("next");
        request = requestAnimationFrame(tick);
      }
    };
    worker.onerror = () => { stop(); setError("failed"); };
    worker.postMessage({ file, config, layers });
    return () => { stop(); modal.close(); };
  }, [file, config, layers]);

  return (
    <dialog ref={dialog} onCancel={close} aria-label={t("encoder.live")}
      className="m-auto max-h-[98dvh] w-fit max-w-[98vw] rounded-2xl bg-[var(--airqr-control-surface)] p-3 text-[var(--airqr-text-primary)] backdrop:bg-black/80">
      <div className="flex items-center justify-between gap-4 pb-2 text-sm font-bold">
        <span className="max-w-[52vw] truncate">{file.name}</span>
        <span>{config.fps} FPS</span>
      </div>
      {!ready && !error && <p role="status">{t("encoder.livePreparing")}</p>}
      {error && <p role="alert">{t(error === "capacity" ? "encoder.liveCapacity" : "encoder.liveFailed")}</p>}
      <canvas ref={canvas} hidden={!ready || !!error} aria-label={t("encoder.live")}
        style={{ width: "min(90vw, 72dvh)", height: "auto", imageRendering: "pixelated" }} />
      <div className="mt-3 flex justify-center gap-3">
        {!error && <Button variant="secondary" disabled={!ready} onClick={() => {
          paused.current = !paused.current;
          setPlaying(!paused.current);
        }}>{t(playing ? "encoder.livePause" : "encoder.liveResume")}</Button>}
        <Button onClick={close}>{t("encoder.liveStop")}</Button>
      </div>
    </dialog>
  );
}

export default function LiveQrControl({ file, config }: Props) {
  const { t } = useTranslation();
  const [layers, setLayers] = useState(1);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={t("encoder.livePalette")} value={layers}
        onChange={event => setLayers(Number(event.target.value))}
        className="airqr-action-button grow rounded-xl px-3 py-3 text-sm font-semibold text-[var(--airqr-text-primary)]">
        {[1, 2, 3, 4].map(n => <option key={n} value={n}>
          {n === 1 ? t("encoder.liveMono") : t("encoder.liveColors", { count: 1 << n })}
        </option>)}
      </select>
      <Button variant="secondary" className="grow" onClick={() => setOpen(true)}>{t("encoder.live")}</Button>
      {open && <LiveView file={file} config={config} layers={layers} close={() => setOpen(false)} />}
    </div>
  );
}
