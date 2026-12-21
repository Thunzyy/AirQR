// The worker sends one pixel per module. Expand it without interpolation
// before the browser composites the canvas, including on fractional zoom.
export function liveQrCanvas(surface: HTMLCanvasElement) {
  const source = document.createElement("canvas");
  const pixels = source.getContext("2d", { alpha: false });
  const output = surface.getContext("2d", { alpha: false });
  if (!pixels || !output) return null;

  const paint = () => {
    output.imageSmoothingEnabled = false;
    output.drawImage(source, 0, 0, surface.width, surface.height);
  };

  // Keep the last frame available when resizing or entering fullscreen in pause.
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    surface.width = Math.round(width * window.devicePixelRatio);
    surface.height = Math.round(height * window.devicePixelRatio);
    paint();
  });
  observer.observe(surface, {
    box: "devicePixelContentBoxSize" in ResizeObserverEntry.prototype ? "device-pixel-content-box" : "content-box",
  });

  return {
    draw(frame: ImageData) {
      if (source.width !== frame.width || source.height !== frame.height) {
        source.width = frame.width;
        source.height = frame.height;
        surface.style.aspectRatio = `${frame.width} / ${frame.height}`;
      }
      pixels.putImageData(frame, 0, 0);
      paint();
    },
    disconnect: () => observer.disconnect(),
  };
}
