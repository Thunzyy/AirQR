"""Single QR, 2–4 bit planes. The low bit carries a luminance-readable QR."""
import cv2
import numpy as np
import zxingcpp


def palette(layers):
    # BGR offsets with approximately zero luma. Reserve pure black/white
    # for common finder patterns and the quiet zone.
    offsets = [(0, 0, 0), (105, -15, -10), (-45, -44, 104),
               (-47, 36, -47), (86, -49, 64), (-49, 1, 16),
               (47, 20, -54), (-46, -18, 54)]
    dark = np.array(offsets[:1 << (layers - 1)], np.int16) + 60
    dark[0] = 0
    table = np.empty((1 << layers, 3), np.uint8)
    table[0::2] = dark
    table[1::2] = 255 - dark[::-1]
    return table


def compose(matrices, scale):
    table = palette(len(matrices))
    labels = sum((matrix >> 7) << i for i, matrix in enumerate(matrices))
    square = table[np.pad(labels, 4, constant_values=len(table) - 1)]
    width = len(square)
    # Calibration stripe outside all four quiet margins.
    stripe = table[np.arange(width) * len(table) // width]
    image = np.vstack((np.tile(stripe, (4, 1, 1)), square))
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)


def unpack(frame, layers, scale):
    # Input has already been rectified to the module grid.
    centers = frame[scale // 2::scale, scale // 2::scale]
    width = centers.shape[1]
    count = 1 << layers
    columns = ((np.arange(count) + 0.5) * width / count).astype(int)
    reference = centers[1:3, columns].mean(axis=0).astype(np.int32)
    samples = centers[4:].astype(np.int32)
    labels = np.zeros(samples.shape[:2], np.uint8)
    best = np.full(labels.shape, 3 * 256**2, np.int32)
    for index, color in enumerate(reference):
        delta = samples - color
        cost = np.einsum("ijk,ijk->ij", delta, delta)
        closer = cost < best
        labels[closer] = index
        np.minimum(cost, best, out=best)
    for bit in range(layers):
        binary = ((labels >> bit) & 1) * 255
        yield cv2.resize(binary, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)


def distort(frame):
    # Reproducible channel imbalance, black offset and moderate blur.
    image = cv2.GaussianBlur(frame, (5, 5), 1.1)
    if image.ndim == 3:
        return cv2.transform(image, np.float32([[0.75, .04, 0, 12], [0, .90, .02, 6],
                                                [.03, 0, .85, 10]]))
    return cv2.convertScaleAbs(image, alpha=.85, beta=10)


def read_layer(image):
    result = zxingcpp.read_barcode(image, formats=zxingcpp.BarcodeFormat.QRCode)
    if result and result.valid:
        return result.bytes
    return None
