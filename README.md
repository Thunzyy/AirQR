<p align="center">
  <img src="assets/logo-animated.svg" alt="AirQR logo: air-gapped file transfer through animated QR codes" width="200" />
</p>

<h1 align="center">AirQR — Air-Gapped File Transfer via Animated QR Codes</h1>

<p align="center"><strong>Move any file between devices with light: no cable, no internet, no Bluetooth, no pairing.</strong></p>

<p align="center">
  <img src="assets/hero-laptop-phone.png" alt="AirQR on a laptop QR viewer and an iPhone encoder, the same transfer on two screens" width="720" />
</p>

<p align="center">
  <a href="https://github.com/Thunzyy/AirQR/stargazers"><img src="https://img.shields.io/github/stars/Thunzyy/AirQR?style=social" alt="GitHub stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
  <a href="https://airqr-demo.pgnrd.fr"><img src="https://img.shields.io/badge/demo-live-2ea44f" alt="Live demo" /></a>
  <img src="https://img.shields.io/badge/stack-Rust%20%7C%20WASM%20%7C%20Flutter-111213" alt="Stack: Rust, WebAssembly, Flutter" />
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=com.airqr.mobile" target="_blank" rel="noopener noreferrer"><img src="assets/google-play-badge.png" alt="Get AirQR on Google Play" width="175" height="52" /></a>
  <a href="https://apps.apple.com/app/airqr/id6840980709" target="_blank" rel="noopener noreferrer"><img src="assets/app-store-badge.svg" alt="Download AirQR on the App Store" width="156" height="52" /></a>
  <a href="https://apps.apple.com/app/airqr/id6840980709?platform=mac" target="_blank" rel="noopener noreferrer"><img src="assets/mac-app-store-badge.svg" alt="Download AirQR on the Mac App Store" width="203" height="52" /></a>
  <a href="https://apps.microsoft.com/detail/9P90L5TKGMD5" target="_blank" rel="noopener noreferrer"><img src="apps/get-airqr/assets/microsoft-store-badge.svg" alt="Get AirQR from Microsoft Store" width="191" height="52" /></a>
</p>

<p align="center">
  <a href="https://airqr-demo.pgnrd.fr" target="_blank" rel="noopener noreferrer"><img src="assets/live-demo-badge.svg" alt="Live demo — Try AirQR in your browser" width="190" height="52" /></a>
</p>

<p align="center">
  <a href="https://get-airqr.pgnrd.fr/">Get AirQR</a>
  ·
  <a href="https://lucas.pgnrd.fr/en/blog/airqr">Blog</a>
  ·
  <a href="docs/deployment/README.md">Install guide</a>
</p>

**AirQR** is an open-source, air-gapped file-transfer tool. It encodes a file into a looping **animated QR-code GIF** using **RaptorQ fountain codes**, then rebuilds the original on another device by scanning the screen. Missing or corrupted frames are tolerated: the receiver does not need every frame, only enough unique packets. Inspired by [divan's txqr](https://github.com/divan/txqr).

**[Color QR codes (beta)](#color-qr-codes-beta)** carry up to four packets per frame. With 16 colors at 10 FPS, Safari on an iPhone read **51.2 kB/s** of useful packet data from a test pattern.

AirQR is not a Wi-Fi replacement. It is for cases where pairing, network, or cables are unavailable or undesirable: secrets, configs, air-gapped machines, two devices that should not share a LAN.



<p align="center">
  <img src="docs/blog/assets/benchmark-5560/benchmark_gif.gif" alt="AirQR transferring a file as a looping animated QR-code GIF on a screen" width="400" />
</p>

## Contents

- [What AirQR is](#what-airqr-is)
- [How it works](#how-it-works)
- [Features](#features)
- [Color QR codes (beta)](#color-qr-codes-beta)
- [Quick start](#quick-start)
- [Compared to other transports](#compared-to-other-transports)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [License](#license)

## What AirQR is

AirQR turns a file, folder, or note into an animated QR GIF on one screen. A phone, tablet, or second computer points its camera at that screen and reconstructs the file locally.

| Surface | Runtime |
| --- | --- |
| Web app | Rust compiled to WebAssembly, React + Vite |
| iPhone / Android / desktop | Flutter calling the same Rust engine over FFI |
| Portable HTML | Single offline file, no install |
| Sync server (optional) | Python + SQLite, for resume and multi-device scans |


**Use it when you need to move data without a network path:** SSH keys, WireGuard configs, 2FA backups, small documents, or any payload between an air-gapped PC and a phone.

## How it works

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/release/store-assets-2026-08/source/iphone-encode-file.png" alt="AirQR encoder: full screen to pick a file, folder, or note" width="220" />
      <p><strong>1. Choose</strong><br />File, folder, or note</p>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/release/store-assets-2026-08/source/iphone-encode-result.png" alt="AirQR encoder: full screen showing the looping animated QR GIF" width="220" />
      <p><strong>2. Encode</strong><br />RaptorQ packets become QR frames</p>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/release/store-assets-2026-08/source/iphone-scanner.png" alt="AirQR scanner: full screen reconstructing the file from the camera" width="220" />
      <p><strong>3. Scan</strong><br />Hold until the progress bar fills</p>
    </td>
  </tr>
</table>

[Fountain codes](https://en.wikipedia.org/wiki/Fountain_code) make this practical. A naive QR slideshow fails if you miss one frame. RaptorQ is rateless: any *K + ε* unique packets rebuild the file, in any order. With 20% overhead, scanning about 83% of the generated frames is enough. The GIF loops until the decoder is done.



## Features

- **Air-gapped by default** — no internet, Bluetooth, Wi-Fi, or USB required for a one-screen to one-camera transfer
- **No pairing, no account, no upload** — data stays on the devices; the GIF is the transport
- **Fountain-code resilience** — missed frames do not block the transfer
- **Same engine everywhere** — Rust core for WASM (web) and native (Flutter)
- **Optional multi-device resume** — a Python sync server can fill packet gaps across scanners
- **Portable HTML** — encode and decode from one file, including on a locked-down machine
- **Smart benchmark** — finds FPS / packet size / ECC for your hardware

## Color QR codes (beta)

In AirQR Web, enable **Advanced Settings → QR color** and choose a palette for a GIF or live display. Keep the calibration strip above the QR code in view. Each layer carries one packet. If the camera struggles to distinguish the colors, try a smaller palette or switch back to black and white.

| Palette | Layers | iPhone test pattern at 10 FPS | Simulated file transfer at 10 FPS | Speedup in simulation |
| --- | ---: | ---: | ---: | ---: |
| Black and white | 1 | Not measured | 11.74 s | 1× |
| 4 colors | 2 | 29.2 kB/s | 5.90 s | 1.99× |
| 8 colors | 3 | 36.8 kB/s | 4.00 s | 2.94× |
| 16 colors | 4 | **51.2 kB/s** | **2.99 s** | **3.93×** |

**iPhone camera.** We counted distinct packets in each roughly three-second window in Safari, at 1,448 payload bytes per packet and 1,000 bytes per kB. The 4- and 8-color runs used an earlier decoder. Over 131.8 seconds, the 16-color decoder (V110) recovered all four layers on 1,441 of 1,496 grids comparable with the sender (96.3%), or 79.8% of all 1,805 frames analyzed. Partial reads also contribute packets. An older black-and-white test on an iPhone 12 scanning a laptop averaged about **8 KB/s** under different conditions.

**Black-and-white comparison.** In Chromium with a simulated camera, we timed the same 176,000-byte GIF payload twice per palette from the first QR displayed until download was ready. The table shows mean times. All eight downloads matched the source byte for byte. The **3.93×** gain applies to that controlled comparison.

**Other hardware.** A Xiaomi phone scanning a four-color live display at 20 FPS reconstructed 256 KiB in 4.68 seconds from the first packet (**56.05 kB/s**, excluding startup), with 61 unique color packets and matching SHA-256 hashes.

**Flutter.** On iOS and Android, enable **Read color QR codes** in scanner settings. Native live display and GIF/ZIP import support 4, 8 and 16 colors. Native GIF export remains monochrome. Use the Web encoder to create a color GIF.

## Quick start

Full install guide (local, Docker, home screen): [docs/deployment/README.md](docs/deployment/README.md)

### Downloads

<p align="center">
  <a href="https://airqr-demo.pgnrd.fr"><img src="https://img.shields.io/badge/Demo-live-2ea44f?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Open the AirQR live demo" /></a>
  <a href="https://get-airqr.pgnrd.fr"><img src="https://img.shields.io/badge/Downloads-all_platforms-111213?style=for-the-badge" alt="All AirQR downloads" /></a>
  <a href="https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-portable.html"><img src="https://img.shields.io/badge/HTML-portable-E34F26?style=for-the-badge&logo=html5&logoColor=white" alt="Download portable AirQR HTML" /></a>
  <a href="https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-windows-x64-setup.exe"><img src="https://img.shields.io/badge/Windows-setup-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Download AirQR for Windows" /></a>
  <a href="https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-linux-x64.deb"><img src="https://img.shields.io/badge/Linux-.deb-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Download AirQR for Linux" /></a>
</p>

- Windows: [Microsoft Store](https://apps.microsoft.com/detail/9P90L5TKGMD5) — recommended for automatic updates — or [installer](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-windows-x64-setup.exe) / [portable ZIP](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-windows-x64.zip).
- Android: [Google Play](https://play.google.com/store/apps/details?id=com.airqr.mobile) / [Download APK](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR.apk)
- iPhone / iPad: [App Store](https://apps.apple.com/app/airqr/id6840980709) / [Download IPA](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR.ipa). The direct IPA is unsigned: sign it before installation.
- macOS: [Mac App Store](https://apps.apple.com/app/airqr/id6840980709?platform=mac) / [Universal ZIP for Apple silicon and Intel](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-macos-universal.zip). The ZIP is not notarized by Apple: unzip and move AirQR to Applications.
- Linux: [.deb for Debian and Ubuntu (amd64)](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-linux-x64.deb)
- Browser, offline: [portable HTML](https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-portable.html)
- All builds: [get-airqr.pgnrd.fr](https://get-airqr.pgnrd.fr)
- Releases: [AirQR v1.1.2](https://github.com/Thunzyy/AirQR/releases/tag/v1.1.2)


### Docker

```bash
docker compose up -d --build

# Open http://localhost:8081
```

### Source

Windows:

```bat
start.bat -http
```

Linux / macOS:

```bash
./start.sh -http
```

This launches the Vite frontend and the optional Python sync server. API and WebSocket requests are proxied automatically.

```bash
git clone https://github.com/Thunzyy/AirQR.git
cd AirQR
```

## Compared to other transports

In a quick test on an iPhone 17 Pro, AirQR reached **53.02 kB/s** with 4 colors, about the same as the NFC estimate below. At 30 FPS, color increased throughput by **44%** over black and white on the same phone.

| Transport | Throughput | 13 kB at this rate | Needs |
| --- | ---: | ---: | --- |
| **AirQR** (iPhone 12, black and white) | ~8 kB/s | ~1.6 s | Camera + screen |
| **AirQR** (iPhone 17 Pro, black and white, 30 FPS) | 36.93 kB/s | ~352 ms | Camera + screen |
| **AirQR** (iPhone 17 Pro, 4 colors, 30 FPS) | **53.02 kB/s** | **~245 ms** | Camera + screen |
| NFC | ~50 kB/s | ~260 ms | NFC radios, tap |
| Bluetooth 5 | ~250 kB/s | ~52 ms | Pairing / discovery |
| AirDrop | ~40 MB/s | ~0.33 ms | Apple devices |
| Wi-Fi 6 | ~150 MB/s | ~0.09 ms | Same network |
| **[HDMI Transfer](https://github.com/Thunzyy/HDMI-transfer)** (1080p60) | **185.28 MB/s** | ~0.07 ms | HDMI cable + capture card |

The 13 kB column estimates payload time by dividing 13,000 bytes by each rate. Actual transfers also take time to start. The iPhone 17 Pro rates come from two 48 KiB transfers per setting. The [fastest verified HDMI Transfer run](https://github.com/Thunzyy/HDMI-transfer/blob/main/docs/benchmarks.md) took 23.18 s for 4 GiB, plus 1.80 s for setup and calibration.

## Documentation

- [Install and deployment](docs/deployment/README.md) — local run, Docker, home screen
- [Architecture](docs/architecture/README.md) — Mermaid diagrams, encode/decode internals, deep dive
- [Sync server](services/sync-server/README.md) — CLI, auth, API (optional)
- [Build scripts](build/README.md) — portable HTML, desktop and mobile bundles
- [Tests](tests/README.md) — Vitest, Playwright, Pytest, Cargo
- Blog: [Animated QR transfer](docs/blog/airqr-animated-qr-transfer.mdx)
- Machine-readable overview: [llms.txt](llms.txt)

## Repository layout

| Path | What it holds |
| --- | --- |
| `packages/airqr-core/` | Rust engine: payloads, RaptorQ packets, QR and GIF rendering, decoding |
| `apps/web/` | Web app (React, Vite, TypeScript) running the engine through WASM |
| `apps/flutter/` | Mobile and desktop app calling the same Rust engine natively |
| `apps/get-airqr/` | Static download page at get-airqr.pgnrd.fr |
| `services/sync-server/` | Optional Python server for shared history, resume, and multi-device scans |
| `build/` | Python build scripts producing the portable HTML and app bundles |
| `tests/` | Web (Vitest, Playwright) and Python (Pytest) suites |
| `shared/`, `assets/` | Shared icons and brand assets |
| `docs/` | Documentation, architecture diagrams, and blog |


## License

[MIT](LICENSE) — Copyright (c) 2026 Lucas Poignard
