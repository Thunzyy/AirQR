import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

class QROverlayPainter extends CustomPainter {
  /// Outline width in camera-image pixels, as drawn by the web scanner.
  static const double webOutlineImagePixels = 4;

  final List<Offset> corners;
  final Size imageSize;
  final Color color;

  QROverlayPainter({
    required List<Offset> corners,
    required this.imageSize,
    required this.color,
  }) : corners = List<Offset>.unmodifiable(corners);

  @override
  void paint(Canvas canvas, Size size) {
    if (corners.length < 4 || imageSize.isEmpty || size.isEmpty) {
      return;
    }

    final fitted = applyBoxFit(BoxFit.cover, imageSize, size);
    final visibleImage = Alignment.center.inscribe(
      fitted.source,
      Offset.zero & imageSize,
    );
    final scale = size.width / visibleImage.width;

    // Same outline as the web scanner: 4 pixels of the camera image
    // (canvas lineWidth = 4), scaled to the preview like the video is.
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = webOutlineImagePixels * scale
      ..strokeJoin = StrokeJoin.miter;
    final path = Path()
      ..addPolygon([
        for (final point in corners) (point - visibleImage.topLeft) * scale,
      ], true);
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(covariant QROverlayPainter oldDelegate) {
    return !listEquals(oldDelegate.corners, corners) ||
        oldDelegate.imageSize != imageSize ||
        oldDelegate.color != color;
  }
}
