import { useTranslation } from "react-i18next";
import Icon from "../ui/Icon";

type ToggleProps = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
};

export function PlaybackToggle({ playing, label, onClick, disabled, className = "" }: ToggleProps & { playing: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={`flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--airqr-action-surface)] text-[var(--airqr-text-primary)] transition-colors hover:bg-[var(--airqr-action-hover)] disabled:opacity-50 ${className}`}>
      <Icon name={playing ? "pause" : "play_arrow"} className="text-[20px]" />
    </button>
  );
}

export function FullscreenToggle({ fullscreen, label, onClick, className = "" }: ToggleProps & { fullscreen: boolean }) {
  return (
    <button type="button" onClick={onClick} data-testid="qr-fullscreen-toggle"
      aria-label={label} title={label} className={`airqr-action-button shrink-0 rounded-full p-2 ${className}`}>
      <Icon name={fullscreen ? "fullscreen_exit" : "fullscreen"} className="text-[20px]" />
    </button>
  );
}

type FpsStepperProps = {
  value: string;
  onChange: (value: string) => void;
  onStep: (delta: number) => void;
  onBlur?: () => void;
  inline?: boolean;
};

export function FpsStepper({ value, onChange, onStep, onBlur, inline }: FpsStepperProps) {
  const { t } = useTranslation();
  const label = t("encoder.playbackFps");
  function step(delta: number) {
    const name = `${label} ${delta < 0 ? "-" : "+"}`;
    return (
      <button type="button" onClick={() => onStep(delta)} aria-label={name} title={name}
        className={`flex shrink-0 items-center justify-center rounded-full bg-[var(--airqr-action-surface)] text-[var(--airqr-text-primary)] transition-colors hover:bg-[var(--airqr-action-hover)] ${inline ? "size-9" : "size-8 sm:size-9"}`}>
        <Icon name={delta < 0 ? "remove" : "add"} className="text-[18px]" />
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1">
      {step(-1)}
      <label className="flex min-w-0 flex-1 items-center justify-center gap-0.5 px-1 text-[var(--airqr-text-primary)]">
        <input aria-label={label} type="number" inputMode="numeric" min={1} max={60}
          value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur}
          onFocus={event => event.target.select()}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
          className={`airqr-number-input min-w-0 rounded-sm bg-transparent text-center font-bold tabular-nums focus-visible:outline-2 ${inline ? "w-6 text-base" : "w-full"}`} />
        {inline && <span className="text-xs font-semibold">FPS</span>}
      </label>
      {step(1)}
    </div>
  );
}
