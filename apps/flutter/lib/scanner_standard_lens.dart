import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// Calls [resetZoom] each time the camera goes from stopped to running.
///
/// On iPhones with dual/triple cameras, mobile_scanner opens the virtual
/// camera at zoom factor 1.0, which is the ultra-wide lens (0.5x). It computes
/// the 1x factor but only applies it on `resetZoomScale()`. Starting at 0.5x
/// makes the QR half the size and blurrier than in Safari (which opens at 1x),
/// so the first detection is slow and dense codes may never be read.
void attachStandardLensOnStart({
  required Listenable listenable,
  required bool Function() isRunning,
  required Future<void> Function() resetZoom,
}) {
  var wasRunning = false;

  void reset() {
    unawaited(
      Future<void>.sync(resetZoom).catchError((Object error) {
        debugPrint('[SCANNER] Standard lens reset failed: $error');
      }),
    );
  }

  void onChange() {
    final running = isRunning();
    if (running && !wasRunning) reset();
    wasRunning = running;
  }

  listenable.addListener(onChange);
  onChange();
}

/// Applies [attachStandardLensOnStart] to an iOS [MobileScannerController].
MobileScannerController withStandardLensOnIOS(
  MobileScannerController controller,
) {
  if (kIsWeb || !Platform.isIOS) return controller;
  attachStandardLensOnStart(
    listenable: controller,
    isRunning: () => controller.value.isRunning,
    resetZoom: controller.resetZoomScale,
  );
  return controller;
}
