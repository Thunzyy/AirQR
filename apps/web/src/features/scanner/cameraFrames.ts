type Processor = new (options: { track: MediaStreamTrack }) => {
  readable: ReadableStream<VideoFrame>;
};

// A preview callback may skip or repeat sensor frames. Once the phase markers
// are visible, prefer an ordered stream with camera timestamps when available.
// The preview stays live and takes over again if the stream stalls.
export class CameraFrames {
  private stream?: MediaStream;
  private reader?: ReadableStreamDefaultReader<VideoFrame>;
  private last = -Infinity;

  receiving(source: HTMLVideoElement["srcObject"], tick: (frame: VideoFrame) => Promise<void>) {
    if (source !== this.stream) this.stop();
    if (!source || !("getVideoTracks" in source)) return false;
    if (!this.stream) {
      this.stream = source;
      // SAFETY: this optional browser extension is feature-tested and construction may fail.
      const { MediaStreamTrackProcessor: Processor } = globalThis as { MediaStreamTrackProcessor?: Processor };
      const track = source.getVideoTracks()[0];
      if (!Processor || !track) return false;
      try {
        this.reader = new Processor({ track }).readable.getReader();
        void this.consume(this.reader, tick);
      } catch {
        return false;
      }
    }
    return !!this.reader && performance.now() - this.last < 100;
  }

  private async consume(reader: ReadableStreamDefaultReader<VideoFrame>, tick: (frame: VideoFrame) => Promise<void>) {
    try {
      while (reader === this.reader) {
        const { done, value } = await reader.read();
        if (done) break;
        try {
          if (reader !== this.reader) return;
          this.last = performance.now();
          await tick(value);
        } finally {
          value.close();
        }
      }
    } catch {
      // The preview callback remains registered, including on camera shutdown.
    } finally {
      if (reader === this.reader) this.reader = undefined;
      reader.releaseLock();
    }
  }

  stop() {
    void this.reader?.cancel().catch(() => undefined);
    this.reader = undefined;
    this.stream = undefined;
    this.last = -Infinity;
  }
}
