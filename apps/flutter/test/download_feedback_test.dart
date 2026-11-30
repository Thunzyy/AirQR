import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

// Product decision (2026-11-30): a finished download shows no success
// snackbar; the native save dialog is the confirmation. Errors still show.
void main() {
  test('downloads do not show a success snackbar', () {
    final offenders = <String>[];
    for (final entity in Directory('lib').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      if (entity.path.contains('${Platform.pathSeparator}l10n')) continue;
      if (entity.readAsStringSync().contains('.decoder_fileSaved')) {
        offenders.add(entity.path);
      }
    }
    expect(offenders, isEmpty);
  });
}
