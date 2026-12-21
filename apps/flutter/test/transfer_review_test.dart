import 'dart:async';

import 'package:airqr_mobile/app/transfer_review.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  const channel = MethodChannel('dev.britannio.in_app_review');
  const hour = Duration(hours: 1);
  final calls = <String>[];
  late Future<bool> Function() available;
  late bool fail;
  late bool current;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    calls.clear();
    current = true;
    fail = false;
    available = () async => true;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call.method);
          if (call.method == 'isAvailable') return available();
          if (fail) throw PlatformException(code: 'unavailable');
          return null;
        });
  });

  Future<void> launch(WidgetTester tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(
      TransferReview(key: UniqueKey(), child: const SizedBox()),
    );
    await tester.pump();
  }

  void success(WidgetTester tester) {
    TransferReview.onSuccess(
      tester.element(find.byType(SizedBox)),
      isCurrent: () => current,
    );
  }

  testWidgets(
    'requests once after a full hour of foreground use and a success',
    (tester) async {
      await launch(tester);
      await tester.pump(const Duration(minutes: 25, seconds: 15));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump(const Duration(hours: 5));
      success(tester);
      await tester.pump();
      expect(calls, isEmpty);

      await tester.pumpWidget(const SizedBox());
      await launch(tester);
      await tester.pump(const Duration(minutes: 34, seconds: 44));
      success(tester);
      await tester.pump();
      expect(calls, isEmpty);
      await tester.pump(const Duration(seconds: 1));
      expect(calls, isEmpty);
      success(tester);
      success(tester);
      await tester.pump();
      expect(calls, ['isAvailable', 'requestReview']);

      await launch(tester);
      await tester.pump(hour);
      success(tester);
      await tester.pump();
      expect(calls, ['isAvailable', 'requestReview']);
    },
    variant: TargetPlatformVariant({
      TargetPlatform.iOS,
      TargetPlatform.android,
      TargetPlatform.macOS,
    }),
  );

  testWidgets(
    'resuming excludes idle time and does not count saved minutes twice',
    (tester) async {
      await launch(tester);
      await tester.pump(const Duration(minutes: 40));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump(hour);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump(const Duration(minutes: 19));
      success(tester);
      await tester.pump();
      expect(calls, isEmpty);
      await tester.pump(const Duration(minutes: 1));
      expect(calls, isEmpty);
      success(tester);
      await tester.pump();
      expect(calls, ['isAvailable', 'requestReview']);
    },
  );

  testWidgets(
    'a background transition or another scan cancels a late store response',
    (tester) async {
      await launch(tester);
      await tester.pump(hour);
      for (final background in [true, false]) {
        final ready = Completer<bool>();
        available = () => ready.future;
        success(tester);
        await tester.pump();
        if (background) {
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.inactive,
          );
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.resumed,
          );
        } else {
          current = false;
        }
        ready.complete(true);
        await tester.pump();
      }
      expect(calls, ['isAvailable', 'isAvailable']);
    },
  );

  testWidgets(
    'unavailable or failed store requests wait for the next success',
    (tester) async {
      await launch(tester);
      await tester.pump(hour);
      available = () async => false;
      success(tester);
      await tester.pump();
      expect(calls, ['isAvailable']);
      available = () async => true;
      fail = true;
      success(tester);
      await tester.pump();
      fail = false;
      success(tester);
      await tester.pump();
      expect(calls, [
        'isAvailable',
        'isAvailable',
        'requestReview',
        'isAvailable',
        'requestReview',
      ]);
    },
  );

  testWidgets(
    'unsupported desktops do not record use or call a store',
    (tester) async {
      await launch(tester);
      await tester.pump(hour);
      success(tester);
      await tester.pump();
      expect(calls, isEmpty);
      expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
    },
    variant: TargetPlatformVariant({
      TargetPlatform.linux,
      TargetPlatform.windows,
    }),
  );
}
