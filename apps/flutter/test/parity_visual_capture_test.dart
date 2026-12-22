// Opt-in captures of real widgets for the web/native parity review.
// flutter test test/parity_visual_capture_test.dart --dart-define=AIRQR_CAPTURE_DIR=...
import 'dart:io';
import 'dart:ui' as ui;

import 'package:airqr_mobile/app/app_shell.dart';
import 'package:airqr_mobile/decoder_page.dart';
import 'package:airqr_mobile/encoder_page.dart';
import 'package:airqr_mobile/history_item.dart';
import 'package:airqr_mobile/history_page.dart';
import 'package:airqr_mobile/history_page_refresh.dart';
import 'package:airqr_mobile/incomplete_scans.dart';
import 'package:airqr_mobile/l10n/app_localizations.dart';
import 'package:airqr_mobile/scanner_page_chrome.dart';
import 'package:airqr_mobile/settings_page.dart';
import 'package:airqr_mobile/settings_page_controller.dart';
import 'package:airqr_mobile/encoder_defaults.dart';
import 'package:airqr_mobile/scanner_config.dart';
import 'package:airqr_mobile/sync_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const captureDirectory = String.fromEnvironment('AIRQR_CAPTURE_DIR');
// Logical window size and pixel ratio, e.g. 1280x800 at 2.0 for Mac App Store
// screenshots. Defaults to the iPhone viewport used for the parity review.
const _captureWidth = int.fromEnvironment(
  'AIRQR_CAPTURE_WIDTH',
  defaultValue: 402,
);
const _captureHeight = int.fromEnvironment(
  'AIRQR_CAPTURE_HEIGHT',
  defaultValue: 874,
);
const _captureRatio = String.fromEnvironment(
  'AIRQR_CAPTURE_RATIO',
  defaultValue: '1',
);
// Settings sub-pages are opened by their English labels, so other locales
// capture the main pages and the settings menu only.
const _captureLocale = String.fromEnvironment(
  'AIRQR_CAPTURE_LOCALE',
  defaultValue: 'en',
);
const _boundaryKey = Key('parity-capture');
// Same labels as AppShell, localized like the real app.
List<AirQrNavItem> _navItems(AppLocalizations l10n) => [
  AirQrNavItem(iconName: 'qr_code_2', label: l10n.nav_encoder),
  AirQrNavItem(iconName: 'qr_code_scanner', label: l10n.nav_decoder),
  AirQrNavItem(
    iconName: 'center_focus_weak',
    assetPath: 'assets/logo.png',
    label: l10n.nav_scanner,
  ),
  AirQrNavItem(iconName: 'history', label: l10n.nav_history),
  AirQrNavItem(iconName: 'settings', label: l10n.nav_settings),
];

class _VisualHistory extends HistoryPageRefreshController {
  final String fixtureDirectory;
  _VisualHistory(this.fixtureDirectory);
  @override
  Future<HistoryPageSnapshot> refresh({bool forceSync = false}) async =>
      HistoryPageSnapshot(
        syncEnabled: true,
        connected: true,
        items: [
          HistoryItem(
            path: '$fixtureDirectory/report.pdf',
            timestamp: DateTime.now().millisecondsSinceEpoch,
            size: 204800,
            isSynced: true,
            serverId: 'report',
          ),
          HistoryItem(
            path: '$fixtureDirectory/notes.txt',
            timestamp: DateTime.now().millisecondsSinceEpoch,
            size: 1024,
            origin: 'generated',
            isLocalOnly: true,
          ),
        ],
        incompleteScans: [
          IncompleteScan(
            id: 'capture-session',
            filename: 'archive.zip',
            startTimestamp: 1,
            lastUpdateTimestamp: DateTime.now().millisecondsSinceEpoch,
            progress: 0.42,
            receivedPackets: 42,
            expectedPackets: 100,
          ),
        ],
      );
}

class _VisualSettings extends SettingsPageController {
  @override
  Future<SettingsPageSnapshot> load() async => SettingsPageSnapshot(
    selectedPreset: ScannerPreset.fast,
    scannerSettings: ScannerSettings.fast(),
    encoderSettings: const EncoderSettingsData(
      fps: EncoderDefaults.fps,
      ecc: EncoderDefaults.errorCorrection,
      packetSize: EncoderDefaults.packetSize,
      raptorqOverhead: EncoderDefaults.raptorqOverhead,
      targetSize: EncoderDefaults.targetQrSize,
      compressionEnabled: true,
      forceChunkMode: false,
    ),
    syncSettings: const SyncSettings(),
    desktopCameraSelection: const DesktopCameraSelectionState(
      devices: [],
      selectedDeviceName: null,
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  for (final dark in [false, true]) {
    testWidgets('capture all pages ${dark ? 'dark' : 'light'}', (tester) async {
      final ratio = double.parse(_captureRatio);
      tester.view.physicalSize = Size(
        _captureWidth * ratio,
        _captureHeight * ratio,
      );
      tester.view.devicePixelRatio = ratio;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SharedPreferences.setMockInitialValues({});
      final previousShadows = debugDisableShadows;
      debugDisableShadows = false;
      addTearDown(() => debugDisableShadows = previousShadows);
      final font = FontLoader('Manrope');
      for (final weight in [
        'Regular',
        'Medium',
        'SemiBold',
        'Bold',
        'ExtraBold',
      ]) {
        font.addFont(rootBundle.load('assets/fonts/Manrope-$weight.ttf'));
      }
      await font.load();
      final materialIcons = FontLoader('MaterialIcons')
        ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
      await materialIcons.load();
      const monoPath = String.fromEnvironment('AIRQR_MONO_FONT');
      if (monoPath.isNotEmpty) {
        final bytes = await tester.runAsync(() => File(monoPath).readAsBytes());
        final mono = FontLoader('monospace')
          ..addFont(Future.value(ByteData.sublistView(bytes!)));
        await mono.load();
      }
      final fixtureDirectory = '$captureDirectory/fixtures';
      await tester.runAsync(() async {
        await Directory(fixtureDirectory).create(recursive: true);
        for (final name in ['report.pdf', 'notes.txt']) {
          await File('$fixtureDirectory/$name').writeAsString('Visual fixture');
        }
      });
      final notifier = ValueNotifier<int>(0);
      addTearDown(notifier.dispose);
      Future<void> mount(Widget child, int index) async {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pumpWidget(
          RepaintBoundary(
            key: _boundaryKey,
            child: MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: dark ? buildAirQrDarkTheme() : buildAirQrLightTheme(),
              locale: const Locale(_captureLocale),
              localizationsDelegates: AppLocalizations.localizationsDelegates,
              supportedLocales: AppLocalizations.supportedLocales,
              home: Scaffold(
                extendBody: true,
                body: child,
                bottomNavigationBar: Builder(
                  builder: (context) => AirQrBottomNav(
                    currentIndex: index,
                    onTap: (_) {},
                    items: _navItems(AppLocalizations.of(context)!),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.runAsync(
          () => precacheImage(
            const AssetImage('assets/logo.png'),
            tester.element(find.byType(Scaffold).first),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }

      Future<void> capture(String name) async {
        await tester.pumpAndSettle();
        final boundary = tester.renderObject<RenderRepaintBoundary>(
          find.byKey(_boundaryKey),
        );
        await tester.runAsync(() async {
          final image = await boundary.toImage(pixelRatio: ratio);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          final output = File(
            '$captureDirectory/${dark ? 'dark' : 'light'}-$name.png',
          );
          await output.parent.create(recursive: true);
          await output.writeAsBytes(bytes!.buffer.asUint8List());
          image.dispose();
        });
      }

      await mount(const EncoderPage(), 0);
      await capture('encoder');
      await tester.tap(find.text('Note').first);
      await tester.pumpAndSettle();
      await capture('encoder-note');
      await mount(const DecoderPage(), 1);
      await capture('decoder');
      await mount(
        ScannerChromeOverlay(
          fps: 60,
          syncSourceName: null,
          showMobileCamera: true,
          showDesktopCamera: false,
          isTorchOn: false,
          displayReceivedPackets: 42,
          displayExpectedPackets: 100,
          localChunkFramesScanned: 42,
          displayTotalPackets: 120,
          displayMissingPackets: 58,
          displayChunks: const [],
          displayProgress: 0.42,
          isComplete: false,
          status: 'Scanning...',
          primaryColor: const Color(0xFF3b82f6),
          successColor: const Color(0xFF22c55e),
          onToggleTorch: () {},
          onOpenMobileCameraSelector: () {},
          onOpenDesktopCameraSelector: null,
          onOpenHelp: () {},
          onReset: () {},
        ),
        2,
      );
      await capture('scanner');
      await mount(
        HistoryPage(
          refreshController: _VisualHistory(fixtureDirectory),
          refreshInterval: const Duration(days: 1),
        ),
        3,
      );
      await capture('history');
      for (final section in <String?>[
        null,
        if (_captureLocale == 'en') ...[
          'Encoder',
          'Scanner',
          'Synchronization',
          'Offline web app',
          'Appearance',
          'Language',
          'Logging',
          'About',
        ],
      ]) {
        await mount(
          SettingsPage(
            settingsChangedNotifier: notifier,
            pageController: _VisualSettings(),
          ),
          4,
        );
        if (section != null) {
          final entry = find.text(section).first;
          await tester.ensureVisible(entry);
          await tester.tap(entry);
          await tester.pumpAndSettle();
        }
        await capture(
          'settings-${section?.toLowerCase().replaceAll(' ', '-') ?? 'menu'}',
        );
      }
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      debugDisableShadows = previousShadows;
    }, skip: captureDirectory.isEmpty);
  }
}
