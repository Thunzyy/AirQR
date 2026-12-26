import 'package:airqr_mobile/history_item.dart';
import 'package:airqr_mobile/history_query.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime.now();
  final items = <HistoryItem>[
    HistoryItem(
      path: '/tmp/zeta.gif',
      timestamp: now.subtract(const Duration(days: 3)).millisecondsSinceEpoch,
      size: 30,
      origin: 'generated',
    ),
    HistoryItem(
      path: '/tmp/alpha.bin',
      timestamp: now.millisecondsSinceEpoch,
      size: 10,
      origin: 'scanned',
    ),
    HistoryItem(
      path: '/tmp/bravo.bin',
      timestamp: now.subtract(const Duration(days: 1)).millisecondsSinceEpoch,
      size: 20,
      origin: 'scanned',
    ),
  ];

  group('filterHistoryItems', () {
    test('all origin filter includes scanned and generated items', () {
      final result = filterHistoryItems(
        items,
        originFilter: 'all',
        searchQuery: '',
        sortBy: HistorySortOption.nameAsc,
      );

      expect(result.map((item) => item.path).toList(), [
        '/tmp/alpha.bin',
        '/tmp/bravo.bin',
        '/tmp/zeta.gif',
      ]);
    });

    test('filters by origin search query and sort option', () {
      final result = filterHistoryItems(
        items,
        originFilter: 'scanned',
        searchQuery: 'br',
        sortBy: HistorySortOption.nameAsc,
      );

      expect(result.map((item) => item.path).toList(), ['/tmp/bravo.bin']);
    });

    test('sorts by descending date by default option value', () {
      final result = filterHistoryItems(
        items,
        originFilter: 'scanned',
        searchQuery: '',
        sortBy: HistorySortOption.dateDesc,
      );

      expect(result.map((item) => item.path).toList(), [
        '/tmp/alpha.bin',
        '/tmp/bravo.bin',
      ]);
    });
  });

  test('date and size sorts do not read paths or reorder the input', () {
    final a = _TrackedItem(timestamp: 2, size: 10);
    final b = _TrackedItem(timestamp: 1, size: 30);
    final c = _TrackedItem(timestamp: 3, size: 20);
    final input = [a, b, c];
    for (final entry in {
      HistorySortOption.dateAsc: [b, a, c],
      HistorySortOption.dateDesc: [c, a, b],
      HistorySortOption.sizeAsc: [a, c, b],
      HistorySortOption.sizeDesc: [b, c, a],
    }.entries) {
      expect(sortHistoryItems(input, sortBy: entry.key), entry.value);
      expect(input, [a, b, c]);
      expect(input.map((item) => item.pathReads), everyElement(0));
    }
  });

  test('name sorts compare only the basename, ignoring case', () {
    final a = HistoryItem(path: r'C:\z\alpha.bin', timestamp: 1, size: 1);
    final b = HistoryItem(path: '/a/BRAVO.bin', timestamp: 1, size: 1);
    expect(sortHistoryItems([b, a], sortBy: HistorySortOption.nameAsc), [a, b]);
    expect(sortHistoryItems([a, b], sortBy: HistorySortOption.nameDesc), [
      b,
      a,
    ]);
  });

  group('groupHistoryItems', () {
    test('groups filtered items by category and older date keys', () {
      final grouped = groupHistoryItems(items);
      final olderKey = historyItemDateKey(items.first);

      expect(grouped['today']!.map((item) => item.path), ['/tmp/alpha.bin']);
      expect(grouped['yesterday']!.map((item) => item.path), [
        '/tmp/bravo.bin',
      ]);
      expect(grouped[olderKey]!.map((item) => item.path), ['/tmp/zeta.gif']);
      expect(grouped.containsKey('older'), isFalse);
    });

    test('orders section keys like the web history view', () {
      final grouped = groupHistoryItems(items);
      final olderKey = historyItemDateKey(items.first);

      expect(historySectionKeys(grouped, sortBy: HistorySortOption.dateDesc), [
        'today',
        'yesterday',
        olderKey,
      ]);
      expect(historySectionKeys(grouped, sortBy: HistorySortOption.dateAsc), [
        olderKey,
        'yesterday',
        'today',
      ]);
    });
  });

  group('sort option storage mapping', () {
    test('round trips stored values', () {
      expect(
        historySortOptionFromStoredValue('name-desc'),
        HistorySortOption.nameDesc,
      );
      expect(
        historySortOptionToStoredValue(HistorySortOption.sizeAsc),
        'size-asc',
      );
    });
  });
  group('countHistoryItems', () {
    test('counts per origin while honoring the search query', () {
      expect(countHistoryItems(items, originFilter: 'all', searchQuery: ''), 3);
      expect(
        countHistoryItems(items, originFilter: 'scanned', searchQuery: ''),
        2,
      );
      expect(
        countHistoryItems(items, originFilter: 'generated', searchQuery: ''),
        1,
      );
      expect(
        countHistoryItems(items, originFilter: 'all', searchQuery: 'BRAVO'),
        1,
      );
      expect(
        countHistoryItems(
          items,
          originFilter: 'generated',
          searchQuery: 'bravo',
        ),
        0,
      );
    });

    test('matches filterHistoryItems for every origin and query', () {
      for (final origin in <String>['all', 'scanned', 'generated']) {
        for (final query in <String>['', 'a', '.bin', 'zeta', 'nope']) {
          expect(
            countHistoryItems(items, originFilter: origin, searchQuery: query),
            filterHistoryItems(
              items,
              originFilter: origin,
              searchQuery: query,
              sortBy: HistorySortOption.dateDesc,
            ).length,
            reason: '$origin / "$query"',
          );
        }
      }
    });
  });
}

class _TrackedItem extends HistoryItem {
  _TrackedItem({required super.timestamp, required super.size})
    : super(path: 'unused');

  int pathReads = 0;

  @override
  String get path {
    pathReads++;
    return super.path;
  }
}
