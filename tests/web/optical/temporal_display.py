"""Present the AirQR test pattern every second refresh on a 60 Hz Windows display."""
import argparse
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import subprocess
import time

import pygame as pg
from pygame._sdl2 import Window, Renderer, Texture


class Adapter(C.Structure):
    _fields_ = [("dc", W.HDC), ("handle", W.UINT), ("luid", W.DWORD * 2), ("source", W.UINT)]


class Vblank(C.Structure):
    _fields_ = [("handle", W.UINT), ("device", W.UINT), ("source", W.UINT)]


def present(x, y, duration):
    # The window can be on a different refresh clock than the primary monitor.
    gdi = C.WinDLL("gdi32")
    gdi.CreateDCW.restype = W.HDC
    dc = gdi.CreateDCW("DISPLAY", display_at(x, y), None, None)
    if not dc:
        raise OSError("Cannot open display")
    adapter = Adapter(dc)
    try:
        if gdi.D3DKMTOpenAdapterFromHdc(C.byref(adapter)):
            raise OSError("Cannot open display adapter")
    finally:
        gdi.DeleteDC(W.HDC(dc))
    blank = Vblank(adapter.handle, 0, adapter.source)
    window = Window("AirQR", size=(639, 639), position=(x, y), borderless=True)
    try:
        renderer = Renderer(window, accelerated=True, vsync=False)
        texture = Texture(renderer, (213, 213), streaming=True)
        script = Path(__file__).with_name("temporalSource.mjs")
        with subprocess.Popen(["node", str(script)], stdout=subprocess.PIPE) as source:
            try:
                start = time.monotonic()
                shown = 0
                while time.monotonic() - start < duration:
                    for event in pg.event.get():
                        if event.type == pg.QUIT or event.type == pg.KEYDOWN and event.key == pg.K_ESCAPE:
                            return
                    frame = source.stdout.read(213 * 213 * 4)
                    if len(frame) != 213 * 213 * 4:
                        raise RuntimeError("Missing QR frame")
                    texture.update(pg.image.frombuffer(frame, (213, 213), "RGBA"))
                    texture.draw(dstrect=(0, 0, 639, 639))
                    for _ in range(2):
                        if gdi.D3DKMTWaitForVerticalBlankEvent(C.byref(blank)):
                            raise OSError("Cannot wait for display refresh")
                    renderer.present()
                    if not shown:
                        start = time.monotonic()
                    shown += 1
            finally:
                source.terminate()
                if shown > 1:
                    print(f"{shown} frames, {(shown - 1) / (time.monotonic() - start):.2f} QR/s")
    finally:
        window.destroy()
        gdi.D3DKMTCloseAdapter(C.byref(W.UINT(adapter.handle)))


def display_at(x, y):
    class Monitor(C.Structure):
        _fields_ = [("size", W.DWORD), ("rect", W.RECT), ("work", W.RECT),
                    ("flags", W.DWORD), ("device", W.WCHAR * 32)]

    user = C.WinDLL("user32")
    user.MonitorFromPoint.restype = W.HANDLE
    monitor = user.MonitorFromPoint(W.POINT(x, y), 0)
    info = Monitor(C.sizeof(Monitor))
    if not monitor or not user.GetMonitorInfoW(W.HANDLE(monitor), C.byref(info)):
        raise ValueError("Choose a point inside a monitor")
    if x + 639 > info.rect.right or y + 639 > info.rect.bottom:
        raise ValueError("The entire 639 x 639 frame must fit on one monitor")
    return info.device


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("x", type=int)
    parser.add_argument("y", type=int)
    parser.add_argument("--seconds", type=float, default=120)
    args = parser.parse_args()
    pg.display.init()
    try:
        present(args.x, args.y, args.seconds)
    finally:
        pg.quit()
