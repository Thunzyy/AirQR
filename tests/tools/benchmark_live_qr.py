"""Compare synthetic profiles. Run after building the live_qr Rust example."""
import argparse
import contextlib
import io
import itertools
import json
from pathlib import Path
import statistics

from live_qr import arguments, run


def benchmark(options):
    results = []
    parser = arguments()
    for size, ecc, layers in itertools.product(options.sizes, options.ecc, options.layers):
        trials = []
        args = parser.parse_args([str(options.file), "--size", str(size), "--ecc", ecc,
                                  "--layers", str(layers), "--distort", "--motion", "--rss",
                                  "--mix", str(options.mix), "--fps", str(options.fps),
                                  "--frames", str(options.frames)])
        args.compress = options.compress
        for _ in range(options.repeat):
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    trials.append(run(args))
            except RuntimeError as err:
                trials.append({"error": str(err)})
        passed = [t for t in trials if "error" not in t]
        # Never rank a profile with a failed round above a reliable one.
        rate = statistics.median(min(t["processing_kB_s"], t["nominal_kB_s"])
                                 for t in passed) if len(passed) == options.repeat else 0
        results.append(dict(size=size, ecc=ecc, layers=layers, trials=trials, score=rate))
        print(f"{size} {ecc} {layers} layers: {len(passed)}/{options.repeat} "
              f"median capped estimate {rate:.2f} kB/s", flush=True)
    results.sort(key=lambda result: result["score"], reverse=True)
    return dict(synthetic=True, fps=options.fps, mix=options.mix, compress=options.compress,
                profiles=results)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("file", type=Path)
    cli.add_argument("--out", type=Path, required=True, help="new JSON report")
    cli.add_argument("--repeat", type=int, default=3)
    cli.add_argument("--sizes", nargs="+", type=int, default=[800, 1600])
    cli.add_argument("--ecc", nargs="+", choices=list("LMQH"), default=["L", "M"])
    cli.add_argument("--layers", type=int, nargs="+", choices=range(1, 5), default=[1, 2, 3, 4])
    cli.add_argument("--mix", type=int, default=5)
    cli.add_argument("--fps", type=int, default=20)
    cli.add_argument("--frames", type=int, default=200)
    cli.add_argument("--compress", action="store_true")
    options = cli.parse_args()
    if options.repeat < 1:
        cli.error("--repeat must be positive")
    with options.out.open("x", encoding="utf-8") as output:
        json.dump(benchmark(options), output, indent=2)
