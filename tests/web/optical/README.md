# Grouped chroma optical experiment

Run `node --test tests/web/optical/*.test.mjs` from the repository root with
the Web app dependencies installed. The round-trip test uses the checked-in
AirQR WASM, two independent normal decoders, and jsQR. It models ideal
sampling with known corners. Camera performance needs a physical test.

## Shared RaptorQ session

The shared-session trial uses one encoder and one decoder. The original
fixed-split experiment is documented below for comparison. Both protocols
are confined to the optical lab.

1. Prepare an uncompressed AirQR payload (zero byte, four-byte big-endian
   filename length, UTF-8 name, file). Generate a random eight-byte nonce
   for each run. Call `sessionHeader(payload.length, nonce)` and
   `generate_raptorq_packets_raw_packed(payload, SYMBOL, 2.4)`.
2. Read sequential batches from the packed result using `packPlane`. Use
   five symbols for the main QR and one per enabled chroma plane. Encode
   each batch as a byte segment at QR level L. The main matrix is 177
   modules wide and the chroma matrices are 81 modules wide. Pass the
   row-major bit arrays to `composeOpticalFrame` and display at integer
   scale. Holding a color matrix over a second refresh consumes no extra
   symbols. The finite packet budget can be replayed if exhausted.
3. Locate the main QR using the ordinary reader. For tightly packed I420,
   call `samplePlane` on Y at full size and separately on U and V at half
   size with the chroma flag set. All three use the same crop-local corners
   in luminance pixels. Refresh the corners when alignment drifts.
4. Decode each grid as a pure QR. Create one `OpticalSession` per transfer
   and call `unpack(bytes, isMain)`. Feed each returned packet to the same
   normal AirQR decoder. Missing color can be covered by subsequent luma
   repairs. Always check the final byte length and SHA-256.

The experimental wire prefix is A7 01, followed by the nonce and the
four-byte payload length. Each record contains a four-byte RaptorQ ID and
568 data bytes. The nonce separates concurrent files of equal length.
It provides no sender authentication. This format needs its own reader
and is disabled in the shipping Web scanner.

## Fixed 90/10 split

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

## Windows temporal QR benchmark

The optional sender presents a single monochrome version 40-L QR every two
refreshes. It uses the checked-in Web WASM and the same phase markers as the
Web worker. This isolates camera performance from browser scheduling on a
multi-monitor PC. Use Node 24+ (native TypeScript), Windows, Python and
`pygame-ce`. Choose a 60 Hz monitor. For example, on a desktop where the
second monitor starts at x=2560, y=0, run from the repository root:

```powershell
python tests/web/optical/temporal_display.py 3098 411 --seconds 120
```

The two arguments are the absolute top-left pixel of a 639 × 639 window.
Press Escape to exit early. The terminal prints the SHA-256 of a new random
5 MiB file and the actual presentation rate on exit. Use the Web scanner in
Turbo with all four margins in view. Compare the decoded file against the
printed SHA-256. Only the optical path carries the file.

In the Web encoder, select a single file eligible for live transfer, low
error correction, color off, 30 fps and the last packet size position
(2936 bytes). The GIF limit remains 2800. The temporal markers are used
for 2800+ byte symbols at 25+ fps. The scanner can still read ordinary
monochrome codes without markers. Compare timings separately for the
browser and the synchronized sender. A 70,000 byte/s run must receive
5,242,880 bytes within 74.90 seconds. Time from the first accepted packet
to completion and report camera startup separately.
