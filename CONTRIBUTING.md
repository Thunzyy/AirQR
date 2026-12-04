# Contributing to AirQR

AirQR is a small project with one maintainer, so every idea, bug report and pull request has a direct effect. You don't need to write code to help.

## Ways to help

| You have… | Do this |
| --- | --- |
| An idea or a use case | Open a [feature idea](https://github.com/Thunzyy/AirQR/issues/new?template=feature_idea.yml). Say what you were trying to move and between which devices. |
| A transfer that failed or was slow | Open a [bug report](https://github.com/Thunzyy/AirQR/issues/new?template=bug_report.yml) with both devices, the file size and the settings. |
| A phone, screen or OS we may not have tested | Run the Smart Benchmark and paste the best settings in an issue. Results from real hardware tune the defaults. |
| A language you speak | Translate the app. Web strings live in `apps/web/src/i18n/locales/`, Flutter strings in `apps/flutter/lib/l10n/` (`.arb` files). English and French exist today. |
| Time to write code | Pick an issue, say you're on it, and open a pull request. |

## Working on the code

The repository layout and quick start are in the [README](README.md#repository-layout). In short:

- `packages/airqr-core/`: Rust engine (RaptorQ packets, QR and GIF rendering, decoding)
- `apps/web/`: React + Vite + TypeScript, running the engine through WASM
- `apps/flutter/`: Android, iOS, Windows, macOS and Linux, calling the same engine over FFI
- `services/sync-server/`: optional Python sync server

Run the app locally with `start.bat -http` (Windows) or `./start.sh -http` (Linux / macOS), or `docker compose up -d --build`.

Test commands for each suite are listed in [tests/README.md](tests/README.md). For Flutter, run `flutter test` in `apps/flutter/`.

## Pull requests

1. Fork the repository and branch from `main`.
2. Keep one change per pull request, and add or update tests for behaviour you change.
3. Use a conventional commit title (`feat:`, `fix:`, `docs:`…).
4. Describe what you tested and on which devices.

For a large change (new transport, new file format, protocol change), open an issue first so we can agree on the approach before you spend time on it.

## License

AirQR is MIT licensed. By contributing, you agree that your contribution is released under the same license.
