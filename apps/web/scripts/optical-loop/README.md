# AirQR optical loop

Private development fixture for the 159-frame, 129-module, eight-color test sequence at 10 FPS. Use Node 24 from apps/web. The reference contains complete source packets. Use only a synthetic test GIF of the expected dimensions with unique primary packets.

```sh
state="$HOME/.local/state/airqr/loop"
mkdir -p -m 700 "$state"
node scripts/grid-reference.mjs /path/to/synthetic.gif > "$state/grids-v1.json"
npm run build -- --outDir "$state/web" --emptyOutDir
node scripts/optical-loop/serve.mjs "$state" 1
```

The server listens on 127.0.0.1 port 5191. Keep the state directory outside the web root. Use the private AirQR preview for Safari. Display `/ecran` on the monitor, open `/boucle` on the phone and start the camera. Include the strip above the QR. Stopping releases the camera. Normal AirQR scans do not use the test reference or send these reports.

On startup the server reads the scanner worker URL from the current Vite entry point. The optical preview serves its own `/sw.js` so updates can take control of existing tabs without caching decoder scripts or reloading the camera. Production PWA caching is unchanged. Run `node --test scripts/optical-loop/preview-sw.test.mjs` to verify the transition in Chromium.

For a fresh file transfer, open `/scanner?stats=1` directly. The result screen reports delivery after the server acknowledges one summary in the private `scan-stats.jsonl` log. The ordinary scanner and resumed sessions do not send these summaries. The summary includes file size, duration, read and calibration counts, sampling pitch, chroma gain and per-layer decode results. The scanner credits each distinct symbol to the first plane that delivered it. Repeated exposures or duplicated layers can increase the accepted count without increasing `extra`. Compare completed transfers of the same file at the same playback speed to measure acceleration.

## Comparing the scanner with the sender

Open `/scanner?stats=1&grilles=1` directly for an eight-color file transfer. Keep the page open until both the grid count and the delivery status appear. The scanner collects up to 256 calibrated exposures within 12 MiB, including failed color layers when the primary packet is readable. After recovery a separate worker compares the grids on the receiving device. File data, filename, packets, images and individual grids stay on the device. Only aggregate numeric measurements are sent.

The `grid.source` field identifies the synthetic sequence from `/ecran` (1), a locally re-encoded single-chunk AirQR GIF of up to 512 packets (2) or a replay of the first 256 live frames (3). Replay runs for at most 20 seconds on files up to 4 MiB. Matching requires the entire primary packet and the same grid dimensions. Unknown or ambiguous packets are skipped. A zero source or zero comparisons means no usable reference.

Divide each layer's `errors` by `compared × modules²`. The `distinct` count excludes repeated exposures. Each `belowOnePercent` count is the number of exposures strictly below 1% on that layer. Compare `before` and `after` over the same `fused` exposures. The nine `regions` per layer run left to right then top to bottom. Rows of the 8×8 `confusion` matrix represent emitted colors and columns represent reconstructed colors. Divide `swatches` by `compared` for the mean RGB of each calibration patch.

The four `views` counts cover full frame with fresh corners, full frame with tracked corners, crop with fresh corners and crop with tracked corners. Each has three corresponding `viewErrors` counts. The three `paths` counts cover direct sampling, band classification and module refinement. Compare the same sequence on both pages to isolate camera framing from encoder differences.

### Rebuild the decoder for an optical trial

When only the scan worker or its imports change, run the following command from `apps/web`. Supply a new directory under the existing state directory. The command prints the hashed worker filename and leaves the running trial untouched.

```sh
node scripts/optical-loop/build-worker.mjs "$state/trial-2"
```

Copy both files from `trial-2/assets` into `web/assets` before updating the configuration as described below. Keep the full build for the initial preview, changes to the app or tracker, type checking and releases. To check parity against a fresh full build of the same revision, run the following command before copying the files.

```sh
for file in "$state/trial-2/assets/"*; do cmp "$file" "$state/web/assets/$(basename "$file")" || exit 1; done
```

For another trial, build into a separate directory and copy the new hashed assets into `web/assets` before changing the configuration. Atomically replace `optical.json` in the state directory with an incremented version, matching worker filename, strip height and palette. Set `freeze` to a frame index or null for playback. Both screens poll the configuration. If the preview restarts, the continuous scanner refreshes its reporting token after a rejected request.

The private `metrics.jsonl` log is capped at 32 MiB. Group by run and version and count each sequence number once. For each layer divide summed errors by 16641 times summed compared frames. Report accepted packets separately. A camera frame missing the primary packet or strip cannot enter the grid comparison. Separate synthetic camera runs from physical devices when reporting results.

Startup reports begin when the scan button is pressed, even if the worker never starts. The numeric `stage` field identifies the camera (0), configuration (1), reference (2), worker loading (3), reader initialization (4), ready (5), script failure (6), WASM failure (7), timeout (8) or camera error (9). `videoState` is the video element's readyState. The default test page tries at most three worker starts per failure before requiring a new scan or trial version. In automatic mode it waits 15 seconds before another group of attempts.

## Hands-free comparison

Open `/ecran?auto=1` on the computer and `/boucle?auto=1` on the phone. Start once and keep both pages visible. When at least five screen pixels fit per module, the sender alternates the largest size with one pixel less per module every 100 seconds. Both sizes run at 10 FPS. Stopping the scan immediately releases the camera and discards pending reports. A screen lock or camera permission revocation can interrupt the session.

The phone compares the scanner's actual ScanRegion tracker with full-frame capture under the same camera constraints. It does not change the stream resolution between profiles. The first four windows use tracking, full frame, full frame and tracking. If full frame consistently delivers over 5% more distinct packets per second, with at least 20 packets in both full-frame windows, the next six windows use full frame. Otherwise they use the scanner tracker. The cycle then repeats. This choice is local to the test page. New decoder versions automatically clear the comparison.

A normal window takes about 4.8 seconds. The three layers reuse the 159 symbol IDs after 53 displayed frames. Deduplicate IDs within each window. Packet rate measures decoder throughput on the fixture, not file recovery speed. The instrumentation adds work and the full app can change camera resolution.

Run these commands from apps/web. The summary skips simulated runs listed by numeric run ID in the state's synthetic.txt, one per line. Use a separate state directory and the optional port argument of serve.mjs for browser tests.

```sh
node --test scripts/optical-loop/*.test.mjs
node scripts/optical-loop/summary.mjs "$HOME/.local/state/airqr/loop"
```

The last 60 windows are keyed by run, version, session and window index. Compare complete windows with similar camera and QR dimensions and use the four comparison windows for paired results. Missing batches, interrupted windows, capture resolution changes and windows reaching the repeat period invalidate the packet rate. The phone buffers up to 25 reports in memory during a network interruption. Summaries deduplicate retries by run and sequence number.

## Compare 4, 8 and 16 colors

Use `/mires.html` on the monitor for fixed-size playback, or `/ecran?auto=1` for two sizes. Pair it with `/boucle?auto=1`. Both ends read the same versioned configuration. Run one command at a time from apps/web. Allow at least 30 seconds per setting. The ordinary `/ecran` page stays on the base fixture.

```sh
state="$HOME/.local/state/airqr/loop"
node scripts/optical-loop/palette.mjs "$state" 4
node scripts/optical-loop/palette.mjs "$state" 8
node scripts/optical-loop/palette.mjs "$state" 16
node scripts/optical-loop/summary.mjs "$state"
```

The two-layer variant takes the upper planes of the rotating eight-color triples. The four-layer variant takes four consecutive primary symbols at a time. Every grid still carries real packets from the same fixture. The reference is used only for scoring. For 16 colors the 159 symbols start repeating within four seconds, so measurement windows end after about 3.6 seconds. Discard partial windows during transitions. Use `completeReads` for the number of exposures with all layers decoded. `triple` counts exactly three layers. The counts from older three-plane clients omit the fourth plane.
