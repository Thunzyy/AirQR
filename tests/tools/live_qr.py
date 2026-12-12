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
    if args.distort:
        frame = distort(frame)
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
    start = time.perf_counter()
    sender = subprocess.Popen([BIN, "send", args.file, str(args.size), args.ecc],
                              stdout=subprocess.PIPE)
    receiver = None
    seen = set()
    decoded = 0
    try:
        if not args.show:
            receiver = subprocess.Popen([BIN, "receive"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        for i in range(args.frames):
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
            if args.drop and i % args.drop == 0:
                continue
            for packet in scan(image, args):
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
                print(f"synthetic SHA-256 OK bytes={len(data)} frames={i+1} "
                      f"decoded={decoded} unique={len(seen)} first_ms={(first-start)*1000:.1f} "
                      f"elapsed_s={elapsed:.3f} simulated_kB_s={len(data)*args.fps/(i+1)/1000:.2f}")
                return
        if not args.show:
            raise RuntimeError("frame budget exhausted")
    finally:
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--size", type=int, default=800)
    parser.add_argument("--ecc", choices=list("LMQH"), default="M")
    parser.add_argument("--fps", type=int, choices=range(1, 121), default=20, metavar="1..120")
    parser.add_argument("--scale", type=int, choices=range(2, 13), default=5)
    parser.add_argument("--frames", type=int, default=1000)
    parser.add_argument("--drop", type=int, default=0, help="skip every Nth image starting with the first")
    parser.add_argument("--layers", type=int, choices=range(1, 5), default=1)
    parser.add_argument("--distort", action="store_true", help="simulate blur and color shift")
    parser.add_argument("--luma", action="store_true", help="read the composite in grayscale only")
    parser.add_argument("--omit", type=int, choices=range(4), help="erase one layer during decoding")
    parser.add_argument("--show", action="store_true", help="display instead of synthetic decoding")
    run(parser.parse_args())
