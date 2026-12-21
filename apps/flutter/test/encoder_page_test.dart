import 'package:airqr_mobile/encoder_page.dart';
import 'package:airqr_mobile/qr_color_settings.dart';
import 'package:airqr_mobile/airqr_theme.dart';
import 'package:airqr_mobile/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('encoder progress uses the selected control color', (
    tester,
  ) async {
    for (final brightness in [Brightness.light, Brightness.dark]) {
      await tester.pumpWidget(
        MaterialApp(
          key: ValueKey(brightness),
          theme: ThemeData(brightness: brightness),
          home: const Scaffold(body: EncoderProgressIndicator()),
        ),
      );

      final indicator = tester.widget<CircularProgressIndicator>(
        find.byType(CircularProgressIndicator),
      );
      expect(
        indicator.color,
        brightness == Brightness.dark
            ? AirQrTheme.darkSwitchSelectedTrack
            : AirQrTheme.lightSwitchSelectedTrack,
      );
    }
  });

  testWidgets('GIF and live actions share Web colors and enabled states', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'airqr_encoder_network_notice_hidden': true,
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: const EncoderPage(),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Advanced Settings'), findsOneWidget);
    for (final key in ['encoder-generate', 'encoder-live']) {
      final button = tester.widget<ElevatedButton>(
        find.descendant(
          of: find.byKey(Key(key)),
          matching: find.byType(ElevatedButton),
        ),
      );
      expect(button.onPressed, isNull);
      final style = button.style!;
      expect(style.backgroundColor!.resolve({}), const Color(0xff3e4955));
      expect(style.foregroundColor!.resolve({}), const Color(0xb8ffffff));
      expect(
        style.backgroundColor!.resolve({WidgetState.disabled}),
        const Color(0x0dffffff),
      );
      expect(
        style.foregroundColor!.resolve({WidgetState.disabled}),
        const Color(0x70ffffff),
      );
      expect(style.textStyle!.resolve({})!.fontSize, 18);
    }
  });

  testWidgets('fresh encoder page uses the shared encoder defaults', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues(<String, Object>{
      'airqr_encoder_network_notice_hidden': true,
    });

    await tester.pumpWidget(
      const MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: EncoderPage(),
      ),
    );
    await tester.pumpAndSettle();

    final pageScroll = tester.widget<SingleChildScrollView>(
      find.byKey(const Key('encoder-page-scroll-view')),
    );
    expect(pageScroll.padding, const EdgeInsets.fromLTRB(16, 16, 16, 128));

    await tester.tap(find.byKey(const Key('encoder-mode-note-option')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(EditableText).first, 'AirQR defaults');
    await tester.pump();
    final gif = find.byKey(const Key('encoder-generate'));
    final live = find.byKey(const Key('encoder-live'));
    expect(tester.getSize(gif).height, 60);
    expect(tester.getSize(live), tester.getSize(gif));
    expect(tester.getTopLeft(live).dy - tester.getBottomLeft(gif).dy, 12);
    expect(find.text('Start live QR'), findsOneWidget);
    expect(find.text('Generate QR GIF'), findsOneWidget);
    await tester.ensureVisible(find.text('Advanced Settings'));
    await tester.tap(find.text('Advanced Settings'));
    await tester.pumpAndSettle();

    expect(find.text('10 fps'), findsOneWidget);
    expect(find.text('1500 bytes'), findsOneWidget);
    expect(find.text('LOW (7%)'), findsOneWidget);
    expect(find.text('177px'), findsOneWidget);
    expect(find.text('1.3x'), findsOneWidget);
    expect(find.text('Redundancy'), findsOneWidget);
    expect(tester.widget<Switch>(find.byType(Switch).at(1)).value, isTrue);
    expect(find.text('QR color'), findsOneWidget);
    expect(find.text('Beta'), findsOneWidget);
    final toggle = find.byKey(const Key('encoder-color-switch'));
    await tester.ensureVisible(toggle);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(find.text('8 colors'), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(QrColorMode.read(prefs).layers, 3);
    await tester.tap(find.byKey(const Key('encoder-color-palette')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('16 colors').last);
    await tester.pumpAndSettle();
    expect(QrColorMode.read(prefs).layers, 4);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(QrColorMode.read(prefs).layers, 1);
    expect(QrColorMode.read(prefs).palette, 4);
  });
}
