type CameraTrack = Pick<MediaStreamTrack, "getCapabilities" | "getSettings" | "getConstraints" | "applyConstraints" | "readyState">;
type Range = { min: number; max: number; step?: number };
type CameraSettings = MediaTrackSettings & {
  exposureMode?: string; exposureCompensation?: number; torch?: boolean;
};
type CameraCapabilities = MediaTrackCapabilities & { exposureCompensation?: Range };

// Compare equal windows of distinct source/repair symbols. A pause, a repeated
// symbol or several views of the same QR must not count as extra throughput.
export class TurboExposure {
  private track?: CameraTrack;
  private header?: Uint8Array;
  private readonly symbols = new Set<number>();
  private start = 0;
  private baseline = 0;
  private initial = 0;
  private phase: "idle" | "baseline" | "trial" | "hold" | "done" = "idle";
  private adjusted = false;
  private pending: Promise<void> = Promise.resolve();

  record(packet: Uint8Array) {
    if (this.phase === "done" || !this.header || packet.length < 10 || !this.header.every((b, i) => b === packet[i])) return;
    this.symbols.add(new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint32(6));
  }

  private apply(track: CameraTrack, value: number) {
    // Preserve constraints already applied by the camera controls, even when
    // switching back to auto while an earlier operation is still pending.
    this.pending = this.pending.then(async () => {
      if (track.readyState !== "live") return;
      const previous = track.getConstraints();
      const exposure: MediaTrackConstraintSet & { exposureCompensation: number } = {
        exposureCompensation: value,
      };
      const advanced = (previous.advanced ?? []).map(item => {
        const copy: MediaTrackConstraintSet & { exposureCompensation?: number } = { ...item };
        delete copy.exposureCompensation;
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
    this.track = undefined;
    this.header = undefined;
    this.phase = "idle";
    this.symbols.clear();
  }

  update(track: CameraTrack | undefined, header: Uint8Array | undefined, now: number) {
    if (this.track !== track || (header && this.header !== header)) this.stop();
    if (!track || this.phase === "done") return;
    if (this.phase === "idle") {
      if (!header || header[4] * 256 + header[5] < 1200) return;
      this.track = track;
      this.header = header;
      this.phase = "done";
      try {
        const caps: CameraCapabilities = track.getCapabilities();
        const settings: CameraSettings = track.getSettings();
        const range = caps.exposureCompensation;
        if (settings.torch || settings.exposureMode !== "continuous" ||
            settings.exposureCompensation !== 0 || !range || range.min > -0.5 ||
            range.max < 0 || (range.step ?? 0) > 0.5) return;
        this.initial = settings.exposureCompensation;
      } catch {
        return;
      }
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
    if (elapsed < 1500) return;
    const rate = this.symbols.size * 1000 / elapsed;
    this.symbols.clear();
    this.start = now;
    if (this.phase === "baseline") {
      if (!header || rate < 3 || rate >= 24) return;
      this.baseline = rate;
      this.phase = "trial";
      this.adjusted = true;
      this.start += 400;
      this.apply(track, -0.5);
      return;
    }
    // Require a useful gain, and roll back if the new setting later stalls.
    if (this.phase === "trial" && rate >= this.baseline + 2) {
      this.phase = "hold";
    } else if (this.phase === "trial" || rate < this.baseline * 0.65) {
      this.phase = "done";
      this.adjusted = false;
      this.apply(track, this.initial);
    }
  }
}
