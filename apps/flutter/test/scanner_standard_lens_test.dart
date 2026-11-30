import 'package:airqr_mobile/scanner_standard_lens.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('resets to the standard lens each time the camera starts', () async {
    final running = ValueNotifier<bool>(false);
    var resets = 0;

    attachStandardLensOnStart(
      listenable: running,
      isRunning: () => running.value,
      resetZoom: () async => resets++,
    );

    expect(resets, 0);
    running.value = true;
    expect(resets, 1);
    running.value = true; // still running: no extra reset
    running.notifyListeners();
    expect(resets, 1);
    running.value = false;
    running.value = true; // restarted (new capture session)
    expect(resets, 2);
  });

  test('resets immediately when attached to a running camera', () async {
    final running = ValueNotifier<bool>(true);
    var resets = 0;

    attachStandardLensOnStart(
      listenable: running,
      isRunning: () => running.value,
      resetZoom: () async => resets++,
    );

    expect(resets, 1);
  });

  test('a failing zoom reset never breaks scanning', () async {
    final running = ValueNotifier<bool>(false);

    attachStandardLensOnStart(
      listenable: running,
      isRunning: () => running.value,
      resetZoom: () => Future<void>.error(StateError('no zoom')),
    );

    running.value = true;
    await Future<void>.delayed(Duration.zero);
  });

  // mobile_scanner (iOS) maps setZoomScale(s) to videoZoomFactor 1 + 4s.
  // On a triple camera factor 1 is the 0.5x ultra-wide and factor 2 the 1x
  // wide lens; on a single wide camera factor 1 is already 1x.
  test('lens zoom scales for a triple camera', () {
    expect(iosBackLensZoomScale(IosBackLens.ultraWide, hasUltraWide: true), 0);
    expect(iosBackLensZoomScale(IosBackLens.wide, hasUltraWide: true), isNull);
    expect(iosBackLensZoomScale(IosBackLens.zoom2x, hasUltraWide: true), 0.75);
  });

  test('lens zoom scales for a camera without ultra-wide', () {
    expect(iosBackLensZoomScale(IosBackLens.wide, hasUltraWide: false), isNull);
    expect(iosBackLensZoomScale(IosBackLens.zoom2x, hasUltraWide: false), 0.25);
  });

  test('ultra-wide is detected from the 1x zoom scale', () {
    expect(standardZoomScaleShowsUltraWide(0.25), isTrue);
    expect(standardZoomScaleShowsUltraWide(0), isFalse);
  });
}
