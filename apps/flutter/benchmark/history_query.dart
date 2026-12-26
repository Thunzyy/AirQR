// Linux x64, from apps/flutter after flutter pub get:
// dart compile exe --packages=.dart_tool/package_config.json benchmark/history_query.dart -o /tmp/history
// TZ=UTC /tmp/history
// Compile against the old checkout and run with --legacy for its four queries.
import 'dart:ffi';
import 'dart:io';
import 'dart:math';

import 'package:airqr_mobile/history_item.dart';
import 'package:airqr_mobile/history_query.dart';

final _cpuMicros = DynamicLibrary.process()
    .lookupFunction<Int64 Function(), int Function()>('clock');

void measure(String label, int Function() run) {
  final expected = run();
  final samples = <int>[];
  for (var i = 0; i < 11; i++) {
    final start = _cpuMicros();
    final result = run();
    samples.add(_cpuMicros() - start);
    if (result != expected) throw StateError('Inconsistent $label');
  }
  samples.sort();
  stdout.writeln(
    '$label: ${samples[5] / 1000} ms CPU (median), result=$expected',
  );
}

void main(List<String> args) {
  final legacy = args.contains('--legacy');
  final sorted = List.generate(
    10000,
    (i) => HistoryItem(
      path:
          '/data/user/0/example/app_flutter/${i.isEven ? "scanned" : "generated"}/'
          '${i % 10 == 0 ? "Report" : "Document"}_${i * 7919 % 100003}_$i.pdf',
      timestamp: 1704067200000 - i * 3600000,
      size: 1024 + i * 37,
      mimeType: 'application/pdf',
      origin: i.isEven ? 'scanned' : 'generated',
    ),
  );
  final shuffled = [...sorted]..shuffle(Random(42));
  for (final items in [sorted, shuffled]) {
    stdout.writeln(
      '${identical(items, sorted) ? "sorted" : "shuffled"}, legacy=$legacy',
    );
    const date = HistorySortOption.dateDesc;
    List<HistoryItem> query(HistorySortOption by) => filterHistoryItems(
      items,
      originFilter: 'all',
      searchQuery: '',
      sortBy: by,
    );
    for (final by in [date, HistorySortOption.sizeAsc]) {
      final rows = query(by);
      if (rows.length != sorted.length) throw StateError('Wrong length');
      for (var i = 0; i < sorted.length; i++) {
        if (!identical(rows[i], sorted[i])) {
          throw StateError('Wrong order for $by');
        }
      }
      measure(by.name, () => query(by).length);
    }

    // Model synchronous queries outside selection mode, without incomplete
    // scans, presentation entries, widgets or rendering.
    final selected = <String>{};
    measure('page', () {
      final visible = query(date);
      final groups = groupHistoryItems(visible);
      final keys = historySectionKeys(groups, sortBy: date);
      var total = keys.length + groups[keys.first]!.length;
      if (legacy) {
        for (var i = 0; i < 3; i++) {
          final rows = query(date);
          total += rows.where((e) => selected.contains(e.path)).toList().length;
        }
      }
      for (final origin in ['all', 'scanned', 'generated']) {
        total += countHistoryItems(
          items,
          originFilter: origin,
          searchQuery: '',
        );
      }
      return total;
    });
  }
}
