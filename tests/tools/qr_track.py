"""Track one QR from the grayscale plane and rectify its calibration stripe."""
import cv2
import numpy as np
import zxingcpp


def camera_view(frame, index):
    h, w = frame.shape[:2]
    # Simulate movement, an abrupt repositioning and short occlusions.
    x = 25 + 8 * np.sin(index / 5) + 70 * ((index // 17) % 2)
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[x, 30], [x+w, 18], [x+w-8, h+38], [x+6, h+15]])
    image = cv2.warpPerspective(frame, cv2.getPerspectiveTransform(src, dst), (w+130, h+65),
                                borderValue=(125, 125, 125))
    if index % 23 == 12:
        image.fill(125)
    return image


class Tracker:
    def __init__(self):
        self.previous = None
        self.acquired = self.tracked = self.missed = 0

    def rectify(self, frame, scale, color):
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
        quad = None
        if self.previous is not None and self.age < 10 and self.previous.shape == gray.shape:
            points, valid, error = cv2.calcOpticalFlowPyrLK(
                self.previous, gray, self.points, None, winSize=(15, 15), maxLevel=2)
            if (valid.all() and error.max() < 24 and np.isfinite(points).all()
                    and np.linalg.norm(points - self.points, axis=1).max() < 20):
                quad = points
                self.age += 1
                self.tracked += 1
        if quad is None:
            code = zxingcpp.read_barcode(gray, formats=zxingcpp.BarcodeFormat.QRCode)
            if not code or not code.valid or "Version" not in code.extra:
                self.previous = None
                self.missed += 1
                return None
            self.side = 17 + 4 * int(code.extra["Version"])
            p = code.position
            quad = np.float32([(a.x, a.y) for a in
                               (p.top_left, p.top_right, p.bottom_right, p.bottom_left)])
            self.age = 0
            self.acquired += 1
        self.previous, self.points = gray, quad
        n = self.side
        top = 8 if color else 4
        dst = np.float32([[4, top], [4+n, top], [4+n, top+n], [4, top+n]]) * scale
        return cv2.warpPerspective(frame, cv2.getPerspectiveTransform(quad, dst),
                                   ((n+8)*scale, (n+top+4)*scale))
