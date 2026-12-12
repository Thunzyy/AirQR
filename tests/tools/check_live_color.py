"""Run after building live_qr with Python 3.11+ and the optical lab dependencies."""
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class ColorTransfer(unittest.TestCase):
    def test_loss_and_luminance(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp, "input.bin")
            source.write_bytes(random.Random(44).randbytes(16384))
            for layers in (1, 2, 3, 4):
                variants = [["--drop", "5"], ["--motion"]]
                if layers > 1:
                    variants.extend([["--luma"], ["--omit", "0"]])
                for options in variants:
                    with self.subTest(layers=layers, options=options):
                        result = subprocess.run(
                            [sys.executable, str(Path(__file__).with_name("live_qr.py")),
                             str(source), "--layers", str(layers), "--distort", "--frames", "45",
                             *options], check=True, capture_output=True, timeout=30)
                        self.assertIn(b"SHA-256 OK", result.stdout)


if __name__ == "__main__":
    unittest.main()
