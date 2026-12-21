type CameraTrack = Pick<MediaStreamTrack, "getCapabilities" | "getSettings" | "getConstraints" | "applyConstraints" | "readyState">;
type Range = { min: number; max: number; step?: number };
type Exposure = {
  exposureMode?: string; exposureCompensation?: number; exposureTime?: number; iso?: number;
};
type CameraSettings = MediaTrackSettings & Exposure & {
  torch?: boolean;
};
type CameraCapabilities = MediaTrackCapabilities & {
  exposureCompensation?: Range; exposureTime?: Range; iso?: Range; exposureMode?: string[];
};

// On dense codes, try to capture a smaller part of a display refresh.
// Use the metered ISO and exposure, and let the packet rate decide.
function shortExposure(caps: CameraCapabilities, settings: CameraSettings, marked: boolean): Exposure | undefined {
  const { exposureTime: time, iso } = settings;
  const target = marked ? 30 : 50;
  if (!caps.exposureMode?.includes("manual") || !caps.iso || !caps.exposureTime ||
      !time || !iso || Math.round(time) < target * 2 || target < caps.exposureTime.min ||
      target > caps.exposureTime.max || (caps.exposureTime.step ?? 0) > 1) return;
  const step = caps.iso.step || 1;
  const gain = Math.min(marked ? 8 : 4, time / target);
  const sensitivity = caps.iso.min + step * Math.round((iso * gain - caps.iso.min) / step);
  if (!Number.isFinite(sensitivity) || sensitivity > caps.iso.max ||
      sensitivity < caps.iso.min || sensitivity * target < iso * time * 0.6) return;
  return { exposureMode: "manual", exposureTime: target, iso: sensitivity };
}

// Compare equal windows of distinct source/repair symbols. A pause, a repeated
// symbol or several views of the same QR must not count as extra throughput.
export class TurboExposure {
  private track?: CameraTrack;
  private header?: Uint8Array;
  private readonly symbols = new Set<number>();
  private start = 0;
  private baseline = 0;
  private initial: Exposure = {};
  private phase: "idle" | "baseline" | "trial" | "hold" | "done" = "idle";
  private adjusted = false;
  private temporal = false;
  private pending: Promise<void> = Promise.resolve();

  record(packet: Uint8Array) {
    if (this.phase === "done" || !this.header || packet.length < 10 || !this.header.every((b, i) => b === packet[i])) return;
    this.symbols.add(new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint32(6));
  }

  private apply(track: CameraTrack, setting: Exposure) {
    // Preserve constraints already applied by the camera controls, even when
    // switching back to auto while an earlier operation is still pending.
    this.pending = this.pending.then(async () => {
      if (track.readyState !== "live") return;
      const previous = track.getConstraints();
      const exposure: MediaTrackConstraintSet & Exposure = { ...setting };
      const advanced = (previous.advanced ?? []).map(item => {
        const copy: MediaTrackConstraintSet & Exposure = { ...item };
        delete copy.exposureCompensation;
        if (setting.exposureMode) {
          delete copy.exposureMode;
          delete copy.exposureTime;
          delete copy.iso;
        }
        return copy;
      }).filter(item => Object.keys(item).length);
      await track.applyConstraints({ ...previous, advanced: [...advanced, exposure] });
    }).catch(() => {
      if (this.track === track) this.phase = "done";
    });
  }

  stop() {
    if (this.adjusted && this.track) this.apply(this.track, this.initial);
    this.adjusted = false;
    this.temporal = false;
    this.track = undefined;
    this.header = undefined;
    this.phase = "idle";
    this.symbols.clear();
  }

  update(track: CameraTrack | undefined, header: Uint8Array | undefined, now: number, marked = false) {
    if (this.track !== track || (header && this.header !== header)) this.stop();
    if (!track || this.phase === "done") return;
    if (this.phase === "idle") {
      if (!header || header[4] * 256 + header[5] < 1200) return;
      this.track = track;
      this.header = header;
      this.phase = "baseline";
      this.start = now;
      return;
    }

    // Allow auto-exposure to settle before scoring a change.
    if (now < this.start) {
      this.symbols.clear();
      return;
    }
    const elapsed = now - this.start;
    // A rolling-shutter transition can span several seconds of bad alignment.
    // Avoid reverting to a long exposure on the first such interval.
    if (elapsed < (this.temporal ? 9000 : 1500)) return;
    const rate = this.symbols.size * 1000 / elapsed;
    this.symbols.clear();
    this.start = now;
    if (this.phase === "baseline") {
      // Changing marks distinguish a completely blurred run from a paused QR.
      if (!header || (rate < 3 && !marked) || rate >= 24) return;
      // Meter after the baseline. Some cameras start at a provisional value.
      this.phase = "done";
      let manual: Exposure | undefined;
      try {
        const caps: CameraCapabilities = track.getCapabilities();
        const settings: CameraSettings = track.getSettings();
        const range = caps.exposureCompensation;
        if (settings.torch || settings.exposureMode !== "continuous" ||
            settings.exposureCompensation !== 0 || !range || range.min > -0.5 ||
            range.max < 0 || (range.step ?? 0) > 0.5) return;
        if (header[4] * 256 + header[5] >= 2400) manual = shortExposure(caps, settings, marked);
      } catch {
        return;
      }
      this.temporal = marked && !!manual;
      this.initial = manual
        ? { exposureMode: "continuous", exposureCompensation: 0 }
        : { exposureCompensation: 0 };
      this.baseline = Math.max(3, rate);
      this.phase = "trial";
      this.adjusted = true;
      this.start += 400;
      this.apply(track, manual ?? { exposureCompensation: -0.5 });
      return;
    }
    // Require a useful gain, and roll back if the new setting later stalls.
    if (this.phase === "trial" && rate >= Math.min(this.temporal ? 24 : Infinity, this.baseline + 2)) {
      this.phase = "hold";
    } else if (this.phase === "trial" || rate < this.baseline * 0.65) {
      this.phase = "done";
      this.adjusted = false;
      this.apply(track, this.initial);
    }
  }
}
