# Grouped chroma optical experiment

Run `node --test tests/web/optical/*.test.mjs` from the repository root with
the Web app dependencies installed. The round-trip test uses the checked-in
AirQR WASM, two independent normal decoders, and jsQR. It models ideal
sampling with known corners. Camera performance needs a physical test.

## Physical setup

- Generate random input without compression. Reserve the last floor(size / 10)
  bytes for color. Use two LiveQr instances with LOW correction and packet
  sizes 2800 and 560. Keep the two decoder states isolated.
- Generate a single-layer frame in the live worker. Before presenting it,
  call `tintGroups(frame, side.next_layers(1))`. The output is one symbol
  with 177 luminance modules and 81 chroma modules per side. Start at
  three screen pixels per luminance module and 20 symbols per second.
- Capture 1080p I420. Keep the packed U plane paired with the Y frame sent
  to each scanner worker. For a successful scan, pass its crop-local corners
  and the U plane to `readGroups(u, uWidth, uHeight, location)`. Use a separate
  reader for the returned grayscale image. Do not feed interleaved NV12 into
  this function.
- Concatenate the decoded main and color byte arrays in order. Verify the
  full SHA-256 against the sender. Measure from first packet through the later
  completion. Count an unfinished layer as a failed transfer.

This experiment assumes a fixed split and a known file pair. It has no
on-wire pairing metadata or recovery when only one layer completes. Keep it
out of the regular scanner and encoder until both cases are handled.
