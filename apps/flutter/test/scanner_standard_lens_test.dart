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
}
