"""Run from the repo root after cargo build --release --example live_qr.
Requires numpy, opencv-python and zxing-cpp. Only use trusted local fixtures.
"""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import time

import cv2
import numpy as np
from qr_track import Tracker, camera_view
from qr_color import compose, distort, read_layer, unpack

BIN = Path("target/release/examples/live_qr" + (".exe" if os.name == "nt" else ""))


def next_matrix(pipe):
    header = pipe.read(1)
    if not header:
        raise RuntimeError("sender stopped before the next QR")
    side = header[0]
    return np.frombuffer(pipe.read(side * side), np.uint8).reshape(side, side)


def render(pipe, args):
    if args.layers > 1:
        return compose([next_matrix(pipe) for _ in range(args.layers)], args.scale)
    matrix = next_matrix(pipe)
    square = np.pad(matrix, 4, constant_values=255)
    return cv2.resize(square, None, fx=args.scale, fy=args.scale, interpolation=cv2.INTER_NEAREST)


def scan(frame, args):
    if args.layers == 1 or args.luma:
        planes = [frame if args.layers == 1 else cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)]
    else:
        planes = unpack(frame, args.layers, args.scale)
    for index, plane in enumerate(planes):
        if index != args.omit:
            packet = read_layer(plane)
            if packet:
                yield packet


def run(args):
    with args.file.open("rb") as file:
        expected = hashlib.file_digest(file, "sha256").digest()
    tracker = Tracker()
    start = time.perf_counter()
    video = cv2.VideoCapture(str(args.video)) if args.video else None
    sender = None if video else subprocess.Popen(
        [BIN, "auto" if args.compress else "send", args.file, str(args.size), args.ecc], stdout=subprocess.PIPE)
    receiver = None
    previous = None
    seen = set()
    decoded = analyzed = empty = 0
    peak = 0
    if args.rss:
        import psutil
        process = psutil.Process()
    try:
        if not args.show:
            receiver = subprocess.Popen([BIN, "receive"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        for i in range(args.frames):
            if video:
                ok, image = video.read()
                if not ok:
                    raise RuntimeError("recording ended before recovery")
                if args.layers == 1:
                    image = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            else:
                image = render(sender.stdout, args)
            if i == 0:
                first = deadline = time.perf_counter()
            if args.show:
                cv2.imshow("AirQR", image)
                deadline = max(deadline + 1 / args.fps, time.perf_counter())
                if cv2.waitKey(max(1, round(1000 * (deadline - time.perf_counter())))) in (27, ord("q")):
                    break
                if cv2.getWindowProperty("AirQR", cv2.WND_PROP_VISIBLE) < 1:
                    break
                continue
            if args.mix:
                original = image
                if previous is not None and i % args.mix == 0:
                    row = image.shape[0] // 2
                    image = np.concatenate((previous[:row], image[row:]))
                previous = original
            if args.drop and i % args.drop == 0:
                continue
            analyzed += 1
            if args.rss and analyzed % 10 == 1:
                peak = max(peak, sum(p.memory_info().rss for p in [process, *process.children()]))
            if args.motion:
                image = camera_view(image, i)
            if args.distort:
                image = distort(image)
            if args.motion or video:
                image = tracker.rectify(image, args.scale, args.layers > 1)
                if image is None:
                    empty += 1
                    continue
            packets = list(scan(image, args))
            if not packets:
                empty += 1
                tracker.previous = None
            for packet in packets:
                decoded += 1
                seen.add(packet[6:10])
                receiver.stdin.write(len(packet).to_bytes(2, "big") + packet)
                receiver.stdin.flush()
                status = receiver.stdout.read(1)
                if status == b"0":
                    continue
                if status != b"1":
                    raise RuntimeError("receiver terminated")
                data = receiver.stdout.read()
                elapsed = time.perf_counter() - start
                if hashlib.sha256(data).digest() != expected:
                    raise RuntimeError("SHA-256 mismatch")
                if args.motion or video:
                    print(f"acquired={tracker.acquired} tracked={tracker.tracked} missed={tracker.missed}")
                mode = "recording" if video else "synthetic"
                fps = video.get(cv2.CAP_PROP_FPS) if video else args.fps
                print(f"{mode} SHA-256 OK bytes={len(data)} frames={i+1} "
                      f"decoded={decoded} unique={len(seen)} first_ms={(first-start)*1000:.1f} "
                      f"elapsed_s={elapsed:.3f} nominal_kB_s={len(data)*fps/(i+1)/1000:.2f}")
                return dict(frames=i+1, decoded=decoded, unique=len(seen), duplicates=decoded-len(seen),
                            analyzed=analyzed, empty=empty, first_ms=(first-start)*1000,
                            elapsed_s=elapsed, bytes=len(data), sampled_rss=peak,
                            wire_bytes=int.from_bytes(packet[:4], "big"),
                            nominal_kB_s=len(data)*fps/(i+1)/1000,
                            processing_kB_s=len(data)/elapsed/1000)
        if not args.show:
            raise RuntimeError("frame budget exhausted")
    finally:
        if video:
            video.release()
        for proc in (sender, receiver):
            if proc:
                if proc.poll() is None:
                    proc.kill()
                proc.wait()
                if proc.stdin:
                    proc.stdin.close()
                proc.stdout.close()
        if args.show:
            cv2.destroyAllWindows()


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--size", type=int, default=800)
    parser.add_argument("--ecc", choices=list("LMQH"), default="M")
    parser.add_argument("--fps", type=int, choices=range(1, 121), default=20, metavar="1..120")
    parser.add_argument("--scale", type=int, choices=range(2, 13), default=5)
    parser.add_argument("--frames", type=int, default=1000)
    parser.add_argument("--drop", type=int, default=0, help="skip every Nth image starting with the first")
    parser.add_argument("--layers", type=int, choices=range(1, 5), default=1)
    parser.add_argument("--mix", type=int, default=0, help="mix adjacent frames every N images")
    parser.add_argument("--motion", action="store_true", help="perspective, movement and occlusions")
    parser.add_argument("--distort", action="store_true", help="simulate blur and color shift")
    parser.add_argument("--luma", action="store_true", help="read the composite in grayscale only")
    parser.add_argument("--omit", type=int, choices=range(4), help="erase one layer during decoding")
    parser.add_argument("--show", action="store_true", help="display instead of synthetic decoding")
    parser.add_argument("--video", type=Path, help="replay a trusted recording against the expected file")
    parser.add_argument("--compress", action="store_true", help="use deflate when smaller")
    parser.add_argument("--rss", action="store_true", help="sample process tree memory with psutil")
    return parser


if __name__ == "__main__":
    parser = arguments()
    options = parser.parse_args()
    if options.video and (options.show or options.motion):
        parser.error("--video is incompatible with --show and --motion")
    run(options)
