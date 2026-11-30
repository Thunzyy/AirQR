import 'dart:ui' show SemanticsAction, Tristate;

import 'package:airqr_mobile/airqr_icon.dart';
import 'package:airqr_mobile/airqr_theme.dart';
import 'package:airqr_mobile/app/app_shell.dart';
import 'package:airqr_mobile/app/nav_insets.dart';
import 'package:airqr_mobile/l10n/app_localizations.dart';
import 'package:airqr_mobile/scanner_result_view.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Widget wrapApp(Widget child) {
    return MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: child,
    );
  }

  testWidgets('ScannerResultView renders metadata and forwards actions', (
    tester,
  ) async {
    var downloaded = false;
    var closed = false;

    await tester.pumpWidget(
      wrapApp(
        ScannerResultView(
          primaryColor: const Color(0xFF3b82f6),
          successColor: const Color(0xFF22c55e),
          filename: 'archive.zip',
          sizeLabel: '4.2 MB',
          durationLabel: '8.1s',
          subtitle: 'Synced from iPhone',
          canDownload: true,
          isSaving: false,
          onDownload: () => downloaded = true,
          onClose: () => closed = true,
        ),
      ),
    );

    expect(find.text('archive.zip'), findsOneWidget);
    expect(find.text('4.2 MB'), findsOneWidget);
    expect(find.text('8.1s'), findsOneWidget);
    expect(find.text('Synced from iPhone'), findsOneWidget);

    await tester.tap(find.text('Download'));
    await tester.pump();
    expect(downloaded, isTrue);

    await tester.tap(find.byKey(const Key('scanner_result_close_button')));
    await tester.pump();
    expect(closed, isTrue);
  });

  testWidgets('ScannerResultView centers its title on the viewport', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(390, 844);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      wrapApp(
        ScannerResultView(
          primaryColor: AirQrTheme.accentBlue,
          successColor: AirQrTheme.success,
          filename: 'archive.zip',
          sizeLabel: null,
          durationLabel: null,
          subtitle: null,
          canDownload: true,
          isSaving: false,
          onDownload: () {},
          onClose: () {},
        ),
      ),
    );

    final title = find.byKey(const Key('scanner_result_header_title'));
    expect(title, findsOneWidget);
    expect(tester.getCenter(title).dx, closeTo(195, 0.5));
  });

  testWidgets('ScannerResultView exposes a localized enabled back action', (
    tester,
  ) async {
    var closed = false;
    final semantics = tester.ensureSemantics();

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('fr'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: ScannerResultView(
          primaryColor: AirQrTheme.accentBlue,
          successColor: AirQrTheme.success,
          filename: 'archive.zip',
          sizeLabel: null,
          durationLabel: null,
          subtitle: null,
          canDownload: true,
          isSaving: false,
          onDownload: () {},
          onClose: () => closed = true,
        ),
      ),
    );

    final back = find.bySemanticsLabel('Retour');
    expect(back, findsOneWidget);
    final data = tester.getSemantics(back).getSemanticsData();
    expect(data.hasAction(SemanticsAction.tap), isTrue);
    expect(data.flagsCollection.isEnabled, Tristate.isTrue);

    await tester.tap(back);
    await tester.pump();
    expect(closed, isTrue);
    semantics.dispose();
  });

  testWidgets('ScannerResultView header supports large text without overflow', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 700);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        theme: buildAirQrDarkTheme(),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: ScannerResultView(
          primaryColor: AirQrTheme.accentBlue,
          successColor: AirQrTheme.success,
          filename: 'archive.zip',
          sizeLabel: null,
          durationLabel: null,
          subtitle: null,
          canDownload: true,
          isSaving: false,
          onDownload: () {},
          onClose: () {},
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    final title = tester.widget<Text>(
      find.byKey(const Key('scanner_result_header_title')),
    );
    expect(title.maxLines, 2);
    expect(title.overflow, TextOverflow.ellipsis);
    final paragraph = tester.renderObject<RenderParagraph>(
      find.byKey(const Key('scanner_result_header_title')),
    );
    expect(
      paragraph.didExceedMaxLines,
      isFalse,
      reason:
          'header ${paragraph.text.toPlainText()} rendered at ${paragraph.size}',
    );
    final titleRect = tester.getRect(
      find.byKey(const Key('scanner_result_header_title')),
    );
    final backRect = tester.getRect(find.bySemanticsLabel('Back'));
    final closeRect = tester.getRect(
      find.byKey(const Key('scanner_result_close_button')),
    );
    expect(
      tester.getCenter(find.byKey(const Key('scanner_result_header_title'))).dx,
      closeTo(160, 0.5),
    );
    expect(backRect.right, lessThanOrEqualTo(titleRect.left));
    expect(titleRect.right, lessThanOrEqualTo(closeRect.left));
  });

  testWidgets('ScannerResultPreview uses the web icon tile for files', (
    tester,
  ) async {
    await tester.pumpWidget(
      wrapApp(
        const Center(
          child: ScannerResultPreview(
            filename: 'archive.zip',
            previewPath: null,
            primaryColor: AirQrTheme.accentBlue,
            successColor: AirQrTheme.success,
          ),
        ),
      ),
    );

    // Web: no card around a file icon, only the 128px rounded tile.
    expect(find.byKey(const Key('scanner_result_preview')), findsNothing);
    final boxFinder = find.byKey(const Key('scanner_result_icon_box'));
    expect(tester.getSize(boxFinder), const Size(128, 128));
    final box = tester.widget<Container>(boxFinder);
    final decoration = box.decoration! as BoxDecoration;
    final context = tester.element(boxFinder);
    expect(decoration.borderRadius, BorderRadius.circular(32));
    expect(decoration.color, AirQrTheme.navActive(context));
    expect(
      decoration.border,
      Border.all(color: AirQrTheme.controlBorder(context)),
    );
    expect(
      find.descendant(
        of: boxFinder,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is AirQrIcon &&
              widget.name == 'folder_zip' &&
              widget.size == 64,
        ),
      ),
      findsOneWidget,
    );

    // Web badge: -bottom-2 -right-2, emerald-500, 4px card-coloured ring.
    final badgeFinder = find.byKey(const Key('scanner_result_success_badge'));
    final boxRect = tester.getRect(boxFinder);
    final badgeRect = tester.getRect(badgeFinder);
    expect(badgeRect.right, closeTo(boxRect.right + 8, 0.5));
    expect(badgeRect.bottom, closeTo(boxRect.bottom + 8, 0.5));
    final badge = tester.widget<Container>(badgeFinder);
    final badgeDecoration = badge.decoration! as BoxDecoration;
    expect(badgeDecoration.color, const Color(0xFF10B981));
    expect(
      badgeDecoration.border,
      Border.all(color: AirQrTheme.card(context), width: 4),
    );
  });

  testWidgets(
    'ScannerResultView download button uses web light button tokens',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.light(),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: ScannerResultView(
            primaryColor: AirQrTheme.accentBlue,
            successColor: const Color(0xFF22c55e),
            filename: 'archive.zip',
            sizeLabel: '4.2 MB',
            durationLabel: '8.1s',
            subtitle: null,
            canDownload: true,
            isSaving: false,
            onDownload: () {},
            onClose: () {},
          ),
        ),
      );

      final downloadButton = tester.widget<ElevatedButton>(
        find.byWidgetPredicate((widget) => widget is ElevatedButton).first,
      );
      expect(
        downloadButton.style?.backgroundColor?.resolve(<WidgetState>{}),
        AirQrTheme.lightPrimaryButtonSurface,
      );
      expect(
        downloadButton.style?.foregroundColor?.resolve(<WidgetState>{}),
        AirQrTheme.lightTextPrimary,
      );
    },
  );

  testWidgets('ScannerResultView shows saving spinner and disables download', (
    tester,
  ) async {
    var downloaded = false;

    await tester.pumpWidget(
      wrapApp(
        ScannerResultView(
          primaryColor: const Color(0xFF3b82f6),
          successColor: const Color(0xFF22c55e),
          filename: 'archive.zip',
          sizeLabel: null,
          durationLabel: null,
          subtitle: null,
          canDownload: false,
          isSaving: true,
          onDownload: () => downloaded = true,
          onClose: () {},
        ),
      ),
    );

    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    await tester.tap(find.text('Download'));
    await tester.pump();

    expect(downloaded, isFalse);
  });

  testWidgets('ScannerResultView uses AirQR icons for result actions', (
    tester,
  ) async {
    await tester.pumpWidget(
      wrapApp(
        ScannerResultView(
          primaryColor: const Color(0xFF3b82f6),
          successColor: const Color(0xFF22c55e),
          filename: 'archive.zip',
          sizeLabel: '4.2 MB',
          durationLabel: '8.1s',
          subtitle: null,
          canDownload: true,
          isSaving: false,
          onDownload: () {},
          onClose: () {},
        ),
      ),
    );

    expect(
      find.byWidgetPredicate(
        (widget) => widget is AirQrIcon && widget.name == 'download',
      ),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) => widget is AirQrIcon && widget.name == 'check',
      ),
      findsOneWidget,
    );
  });

  testWidgets('ScannerResultView renders note preview and forwards copy', (
    tester,
  ) async {
    var copied = false;

    await tester.pumpWidget(
      wrapApp(
        ScannerResultView(
          primaryColor: const Color(0xFF3b82f6),
          successColor: const Color(0xFF22c55e),
          filename: 'note.md',
          sizeLabel: '24 bytes',
          durationLabel: '0.2s',
          subtitle: 'Completed on Desktop',
          isNote: true,
          noteContent: '# hello\nworld',
          canDownload: false,
          isSaving: false,
          onDownload: () {},
          onCopy: () => copied = true,
          onClose: () {},
        ),
      ),
    );

    expect(find.byKey(const Key('note_view')), findsOneWidget);
    expect(find.text('note.md'), findsOneWidget);
    expect(find.text('# hello\nworld'), findsOneWidget);
    expect(find.byKey(const Key('scanner_note_copy_button')), findsOneWidget);
    expect(find.byKey(const Key('note_view_line_count')), findsOneWidget);
    expect(
      find.byWidgetPredicate(
        (widget) => widget is AirQrIcon && widget.name == 'content_copy',
      ),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) => widget is AirQrIcon && widget.name == 'close',
      ),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) => widget is AirQrIcon && widget.name == 'qr_code_scanner',
      ),
      findsOneWidget,
    );

    await tester.tap(find.text('Copy'));
    await tester.pump();

    expect(copied, isTrue);
  });

  ScannerResultView fileResult() => ScannerResultView(
    primaryColor: AirQrTheme.accentBlue,
    successColor: AirQrTheme.success,
    filename: 'diagnostic-sites.json',
    sizeLabel: '611.12 KB',
    durationLabel: '4.5s',
    subtitle: null,
    canDownload: true,
    isSaving: false,
    onDownload: () {},
    onClose: () {},
  );

  // On device the real font makes "File saved" narrow; the header Stack used
  // to shrink to the title and pull the back/close actions toward the middle.
  testWidgets('ScannerResultView header actions sit at the screen edges', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(900, 844);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(wrapApp(fileResult()));

    final back = find.byKey(const Key('scanner_result_back_button'));
    final close = find.byKey(const Key('scanner_result_close_button'));
    expect(tester.getRect(back).left, closeTo(12, 0.5));
    expect(tester.getRect(close).right, closeTo(900 - 12, 0.5));
  });

  testWidgets('ScannerResultView back button matches the web round button', (
    tester,
  ) async {
    await tester.pumpWidget(wrapApp(fileResult()));

    final back = find.byKey(const Key('scanner_result_back_button'));
    expect(tester.getSize(back), const Size(46, 46));
    final button = tester.widget<IconButton>(back);
    final context = tester.element(back);
    expect(
      button.style?.backgroundColor?.resolve(<WidgetState>{}),
      AirQrTheme.backSurface(context),
    );
    expect(button.style?.shape?.resolve(<WidgetState>{}), isA<CircleBorder>());
  });

  testWidgets('ScannerResultView keeps its actions above the app navigation', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(402, 874);
    addTearDown(tester.view.reset);
    const navClearance = 110.0;

    await tester.pumpWidget(
      wrapApp(
        AirQrNavInsets(bottomClearance: navClearance, child: fileResult()),
      ),
    );

    final navTop = 874 - navClearance;
    expect(
      tester
          .getRect(find.byKey(const Key('scanner_result_download_button')))
          .bottom,
      lessThanOrEqualTo(navTop),
    );
    expect(
      tester.getRect(find.text('Scan again')).bottom,
      lessThanOrEqualTo(navTop),
    );
  });

  testWidgets('ScannerResultView uses the web title and scan again text', (
    tester,
  ) async {
    await tester.pumpWidget(wrapApp(fileResult()));

    expect(find.text('Scan Result'), findsOneWidget);
    expect(find.text('Scan again'), findsOneWidget);
    expect(find.text('File saved'), findsNothing);
  });

  testWidgets('scan duration reads like the web', (tester) async {
    late String english;
    late String french;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) {
            english = formatScanDuration(
              lookupAppLocalizations(const Locale('en')),
              4.51,
            );
            french = formatScanDuration(
              lookupAppLocalizations(const Locale('fr')),
              4.51,
            );
            return const SizedBox();
          },
        ),
      ),
    );

    expect(english, 'Scanned in 4.5s');
    expect(french, 'Scanné en 4.5s');
  });
}
