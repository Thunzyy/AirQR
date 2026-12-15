import { GifWriter } from "omggif";
import { writeGifFrame } from "./gifWriterInterop";
import { livePalette, paletteStrip, STRIPE_HEIGHT } from "./livePalette";

// Each group of L QR grids produces L full frames. Rotate the bit planes so
// each packet is readable by luminance alone once, even in a partial group.
export function createColorGif(width: number, total: number, frameDelay: number, layers: 2 | 3 | 4) {
  const height = width + STRIPE_HEIGHT;
  const palette = livePalette(layers).map(([r, g, b]) => (r << 16) | (g << 8) | b);
  const pixels = new Uint8Array(width * height);
  const strip = paletteStrip(width, palette.length);
  pixels.set(strip);
  const labels = pixels.subarray(strip.length);
  // Full frames have independent LZW streams. Keep the compressed frames, not
  // a second copy of every raw QR. Allow for 12-bit codes and block headers.
  const scratch = new Uint8Array(2 * pixels.length + 1024);
  const writer = new GifWriter(scratch, width, height, { palette, loop: 0 });
  const header = writer.getOutputBufferPosition();
  const frames: Uint8Array[] = [];
  let length = header;
  let pending = 0;

  function writeFrame(grid: Uint8Array) {
    if (grid.length !== labels.length) throw new Error("Inconsistent QR dimensions");
    // Rust renders black as 1, the common color palette uses 1 for white.
    for (let i = 0; i < grid.length; i++) labels[i] |= (1 - grid[i]) << pending;
    pending++;
    if (pending < layers && frames.length + pending < total) return;

    // Repeat the first plane for unused bits so white margins stay white.
    const mask = (1 << pending) - 1;
    const padding = (palette.length - 1) ^ mask;
    for (let rotation = 0; rotation < pending; rotation++) {
      for (let i = 0; i < labels.length; i++) {
        const bits = labels[i] & mask;
        const rotated = rotation ? (bits >> 1) | ((bits & 1) << (pending - 1)) : bits;
        labels[i] = rotated | ((rotated & 1) ? padding : 0);
      }
      writer.setOutputBufferPosition(header);
      const end = writeGifFrame(writer, {
        x: 0, y: 0, width, height, indexedPixels: pixels,
        delay: Math.floor(frameDelay / 10), disposal: 2,
      });
      if (end >= scratch.length) throw new Error("GIF frame exceeds buffer");
      frames.push(scratch.slice(header, end));
      length += end - header;
    }
    labels.fill(0);
    pending = 0;
  }

  function finalize() {
    if (frames.length !== total || pending) throw new Error("Incomplete color GIF");
    const output = new Uint8Array(length + 1);
    output.set(scratch.subarray(0, header));
    let offset = header;
    // Send one frame from every group before repeating any group. A color
    // reader can recover all packets in the first ceil(total / L) frames.
    for (let rotation = 0; rotation < layers; rotation++) {
      for (let i = rotation; i < frames.length; i += layers) {
        output.set(frames[i], offset);
        offset += frames[i].length;
      }
    }
    output[offset] = 0x3b; // GIF trailer
    return output;
  }

  return { writeFrame, getWrittenFrames: () => frames.length, finalize };
}
