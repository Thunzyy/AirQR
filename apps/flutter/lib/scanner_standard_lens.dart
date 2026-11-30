import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// Back lenses the iOS scanner can switch between.
///
/// mobile_scanner opens the dual/triple virtual camera, which moves between
/// its physical lenses as the zoom changes, so a lens is a zoom level. The
/// plugin caps the zoom factor at 5, which keeps the 3x/5x telephoto out of
/// reach; 2x is the closest it offers.
enum IosBackLens { ultraWide, wide, zoom2x }

/// Lens choice for the iOS back camera, shared by successive controllers.
class IosLensState {
  IosBackLens lens = IosBackLens.wide;

  /// Whether the back camera has an ultra-wide lens (0.5x). Learnt from the
  /// 1x zoom scale the plugin reports once the camera runs.
  bool hasUltraWide = false;
}

/// mobile_scanner (iOS) maps `setZoomScale(s)` to `videoZoomFactor = 1 + 4s`.
/// On a triple camera factor 1 is the 0.5x ultra-wide and factor 2 the 1x
/// lens; on a single wide camera factor 1 is already 1x. Returns null when
/// the 1x lens (`resetZoomScale`) is the right setting.
double? iosBackLensZoomScale(IosBackLens lens, {required bool hasUltraWide}) {
  switch (lens) {
    case IosBackLens.wide:
      return null;
    case IosBackLens.ultraWide:
      return hasUltraWide ? 0 : null;
    case IosBackLens.zoom2x:
      return hasUltraWide ? 0.75 : 0.25;
  }
}

/// After `resetZoomScale`, a zoom scale above 0 means 1x is not the widest
/// factor, i.e. the camera also has an ultra-wide lens.
bool standardZoomScaleShowsUltraWide(double zoomScale) => zoomScale > 0.01;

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

/// Puts the running iOS camera on the chosen back lens.
Future<void> applyIosBackLens(
  MobileScannerController controller,
  IosLensState? lensState,
) async {
  await controller.resetZoomScale();
  // The same controller can be switched to the front camera.
  final isFrontCamera = controller.value.cameraDirection == CameraFacing.front;
  if (lensState == null || isFrontCamera) return;
  final scale = iosBackLensZoomScale(
    lensState.lens,
    hasUltraWide: lensState.hasUltraWide,
  );
  if (scale != null) await controller.setZoomScale(scale);
}

/// Opens the iOS camera on 1x (or on the lens chosen in [lensState]) every
/// time it starts, and learns whether the back camera has an ultra-wide lens.
MobileScannerController withStandardLensOnIOS(
  MobileScannerController controller, {
  IosLensState? lensState,
}) {
  if (kIsWeb || !Platform.isIOS) return controller;
  attachStandardLensOnStart(
    listenable: controller,
    isRunning: () => controller.value.isRunning,
    resetZoom: () => applyIosBackLens(controller, lensState),
  );
  if (lensState != null) {
    controller.addListener(() {
      final value = controller.value;
      if (value.isRunning &&
          value.cameraDirection != CameraFacing.front &&
          lensState.lens == IosBackLens.wide &&
          standardZoomScaleShowsUltraWide(value.zoomScale)) {
        lensState.hasUltraWide = true;
      }
    });
  }
  return controller;
}
