import 'dart:ui' show PointerDeviceKind, SemanticsAction, Tristate;

import 'package:airqr_mobile/airqr_icon.dart';
import 'package:airqr_mobile/airqr_theme.dart';
import 'package:airqr_mobile/app/app_shell.dart';
import 'package:airqr_mobile/app/nav_insets.dart';
import 'package:airqr_mobile/l10n/app_localizations.dart';
import 'package:airqr_mobile/note_view.dart';
import 'package:airqr_mobile/settings_page.dart';
import 'package:airqr_mobile/history_page.dart';
import 'package:airqr_mobile/widgets/airqr_press_feedback.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  const navItems = [
    AirQrNavItem(iconName: 'qr_code_2', label: 'Encodeur'),
    AirQrNavItem(iconName: 'qr_code_scanner', label: 'Décodeur'),
    AirQrNavItem(iconName: 'center_focus_weak', label: 'Scanner'),
    AirQrNavItem(iconName: 'history', label: 'Historique'),
    AirQrNavItem(iconName: 'settings', label: 'Paramètres'),
  ];

  testWidgets('Light theme uses gray for neutral icons', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildAirQrLightTheme(),
        home: Builder(
          builder: (context) {
            expect(
              Theme.of(context).iconTheme.color,
              AirQrTheme.lightIconPrimary,
            );
            expect(
              AirQrTheme.resolveIconColor(context, AirQrTheme.lightTextPrimary),
              AirQrTheme.lightIconPrimary,
            );
            expect(
              AirQrTheme.resolveIconColor(context, AirQrTheme.lightDangerText),
              AirQrTheme.lightDangerText,
            );
            return const AirQrIcon('settings');
          },
        ),
      ),
    );

    expect(find.byType(AirQrIcon), findsOneWidget);
  });

  testWidgets('Dark theme keeps neutral icons white', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildAirQrDarkTheme(),
        home: Builder(
          builder: (context) {
            expect(
              Theme.of(context).iconTheme.color,
              AirQrTheme.darkIconPrimary,
            );
            expect(
              AirQrTheme.resolveIconColor(context, AirQrTheme.darkTextPrimary),
              AirQrTheme.darkIconPrimary,
            );
            return const AirQrIcon('settings');
          },
        ),
      ),
    );

    expect(find.byType(AirQrIcon), findsOneWidget);
  });

  Future<void> pumpBottomNav(WidgetTester tester) {
    return tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: AirQrBottomNav(
            currentIndex: 1,
            onTap: (_) {},
            items: navItems,
          ),
        ),
      ),
    );
  }

  for (final activeIndex in [0, 4]) {
    testWidgets(
      'Bottom nav active indicator is centered at edge tab $activeIndex',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              bottomNavigationBar: AirQrBottomNav(
                currentIndex: activeIndex,
                onTap: (_) {},
                items: const [
                  AirQrNavItem(iconName: 'qr_code_2', label: 'Encodeur'),
                  AirQrNavItem(iconName: 'qr_code_scanner', label: 'Décodeur'),
                  AirQrNavItem(iconName: 'center_focus_weak', label: 'Scanner'),
                  AirQrNavItem(iconName: 'history', label: 'Historique'),
                  AirQrNavItem(iconName: 'settings', label: 'Paramètres'),
                ],
              ),
            ),
          ),
        );

        final navRect = tester.getRect(
          find.byKey(const Key('airqr-bottom-nav')),
        );
        final indicatorRect = tester.getRect(
          find.byKey(const Key('airqr-bottom-nav-active-indicator')),
        );
        final itemRect = tester.getRect(
          find.byKey(Key('airqr-bottom-nav-item-$activeIndex')),
        );
        final itemWidth = (navRect.width - 16) / 5;
        final activeCenter =
            navRect.left + 8 + (itemWidth * activeIndex) + (itemWidth / 2);
        final safeLeft = navRect.left - 1;
        final safeRight = navRect.right + 1;

        expect(indicatorRect.width, closeTo(itemWidth + 17, 1));
        expect(indicatorRect.height, greaterThanOrEqualTo(60));
        expect(indicatorRect.center.dx, closeTo(activeCenter, 1));
        expect(itemRect.center.dx, closeTo(indicatorRect.center.dx, 1));
        expect(indicatorRect.left, greaterThanOrEqualTo(safeLeft));
        expect(indicatorRect.right, lessThanOrEqualTo(safeRight));
      },
    );
  }

  testWidgets('Bottom nav keeps a borderless clipped-free shell', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: AirQrBottomNav(
            currentIndex: 0,
            onTap: (_) {},
            items: const [
              AirQrNavItem(iconName: 'qr_code_2', label: 'Encodeur'),
              AirQrNavItem(iconName: 'qr_code_scanner', label: 'Décodeur'),
              AirQrNavItem(iconName: 'center_focus_weak', label: 'Scanner'),
              AirQrNavItem(iconName: 'history', label: 'Historique'),
              AirQrNavItem(iconName: 'settings', label: 'Paramètres'),
            ],
          ),
        ),
      ),
    );

    final nav = tester.widget<Container>(
      find.byKey(const Key('airqr-bottom-nav')),
    );

    expect(nav.clipBehavior, Clip.none);
  });

  testWidgets('Bottom nav uses the shared web navigation surface', (
    tester,
  ) async {
    await pumpBottomNav(tester);

    final nav = tester.widget<Container>(
      find.byKey(const Key('airqr-bottom-nav')),
    );
    final decoration = nav.decoration! as BoxDecoration;

    expect(
      decoration.color,
      AirQrTheme.navSurface(
        tester.element(find.byKey(const Key('airqr-bottom-nav'))),
      ).withValues(alpha: 1),
    );
    expect(decoration.color?.a, 1);
    expect(decoration.boxShadow, isNotEmpty);
  });

  testWidgets('Bottom nav pointer overlays stay transparent', (tester) async {
    await pumpBottomNav(tester);

    expect(find.byType(AirQrPressFeedback), findsNWidgets(5));

    final inkWellFinder = find.descendant(
      of: find.byKey(const Key('airqr-bottom-nav-item-0')),
      matching: find.byType(InkWell),
    );
    final inkWell = tester.widget<InkWell>(inkWellFinder);

    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: Offset.zero);
    await mouse.moveTo(tester.getCenter(inkWellFinder));
    await tester.pump();

    expect(
      inkWell.overlayColor?.resolve({WidgetState.hovered}),
      Colors.transparent,
    );

    final touch = await tester.startGesture(tester.getCenter(inkWellFinder));
    await tester.pump();
    expect(
      inkWell.overlayColor?.resolve({WidgetState.pressed}),
      Colors.transparent,
    );
    final pressedScale = tester.widget<AnimatedScale>(
      find
          .descendant(
            of: find.byKey(const Key('airqr-bottom-nav-item-0')),
            matching: find.byType(AnimatedScale),
          )
          .first,
    );
    expect(pressedScale.scale, 0.96);
    await touch.up();
    await mouse.removePointer();
  });

  testWidgets('Bottom nav active indicator uses pill geometry', (tester) async {
    await pumpBottomNav(tester);

    final indicator = tester.widget<DecoratedBox>(
      find.byKey(const Key('airqr-bottom-nav-active-indicator')),
    );
    final decoration = indicator.decoration as ShapeDecoration;

    expect(decoration.shape, isA<StadiumBorder>());
  });

  testWidgets('Bottom nav active indicator contains selected icon and label', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.binding.setSurfaceSize(const Size(390, 800));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: AirQrBottomNav(
            currentIndex: 4,
            onTap: (_) {},
            items: navItems,
          ),
        ),
      ),
    );

    final indicatorRect = tester.getRect(
      find.byKey(const Key('airqr-bottom-nav-active-indicator')),
    );
    final selectedItem = find.byKey(const Key('airqr-bottom-nav-item-4'));
    final iconRect = tester.getRect(
      find.descendant(of: selectedItem, matching: find.byType(AirQrIcon)),
    );
    final labelBox = tester.renderObject<RenderBox>(
      find.descendant(of: selectedItem, matching: find.text('Paramètres')),
    );
    final labelRect = Rect.fromPoints(
      labelBox.localToGlobal(Offset.zero),
      labelBox.localToGlobal(labelBox.size.bottomRight(Offset.zero)),
    );

    expect(iconRect.left, greaterThanOrEqualTo(indicatorRect.left));
    expect(iconRect.top, greaterThanOrEqualTo(indicatorRect.top));
    expect(iconRect.right, lessThanOrEqualTo(indicatorRect.right));
    expect(iconRect.bottom, lessThanOrEqualTo(indicatorRect.bottom));
    expect(labelRect.left, greaterThanOrEqualTo(indicatorRect.left));
    expect(labelRect.top, greaterThanOrEqualTo(indicatorRect.top));
    expect(labelRect.right, lessThanOrEqualTo(indicatorRect.right));
    expect(labelRect.bottom, lessThanOrEqualTo(indicatorRect.bottom));
    expect(labelRect.left - indicatorRect.left, greaterThanOrEqualTo(8));
    expect(indicatorRect.right - labelRect.right, greaterThanOrEqualTo(8));
    expect(iconRect.top - indicatorRect.top, greaterThanOrEqualTo(8));
    expect(indicatorRect.bottom - labelRect.bottom, greaterThanOrEqualTo(9));
  });

  testWidgets('Bottom nav keeps every normal-scale label fully readable', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.binding.setSurfaceSize(const Size(390, 800));

    for (var index = 0; index < navItems.length; index++) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            bottomNavigationBar: AirQrBottomNav(
              currentIndex: index,
              onTap: (_) {},
              items: navItems,
            ),
          ),
        ),
      );

      final selectedItem = find.byKey(Key('airqr-bottom-nav-item-$index'));
      final labelFinder = find.descendant(
        of: selectedItem,
        matching: find.text(navItems[index].label),
      );
      final label = tester.widget<Text>(labelFinder);
      final paragraph = tester.renderObject<RenderParagraph>(labelFinder);

      expect(label.maxLines, 1);
      expect(label.overflow, isNot(TextOverflow.ellipsis));
      expect(paragraph.didExceedMaxLines, isFalse);
    }
  });

  testWidgets('Bottom nav gives every destination a 48dp target', (
    tester,
  ) async {
    await pumpBottomNav(tester);

    for (var index = 0; index < navItems.length; index++) {
      final size = tester.getSize(
        find.byKey(Key('airqr-bottom-nav-item-$index')),
      );
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));
    }
  });

  testWidgets(
    'MainPage keeps bottom navigation at compact and desktop widths',
    (tester) async {
      addTearDown(() => tester.binding.setSurfaceSize(null));

      Future<void> pumpAt(double width) async {
        await tester.binding.setSurfaceSize(Size(width, 900));
        await tester.pumpWidget(
          MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: MainPage(
              buildScannerPage:
                  ({required settingsChangedNotifier, required isActive}) =>
                      const SizedBox.shrink(),
            ),
          ),
        );
        await tester.pump();
      }

      for (final width in [390.0, 1600.0]) {
        await pumpAt(width);
        final pages = tester.getRect(find.byKey(const Key('airqr-page-stack')));
        expect(pages.width, width.clamp(0, 850));
        expect(pages.center.dx, width / 2);
        expect(find.byType(AirQrBottomNav), findsOneWidget);
        expect(find.byType(NavigationRail), findsNothing);
        for (var index = 0; index < 5; index++) {
          expect(
            find.byKey(Key('airqr-bottom-nav-item-$index')),
            findsOneWidget,
          );
        }
      }

      final navRect = tester.getRect(find.byKey(const Key('airqr-bottom-nav')));
      expect(navRect.width, lessThanOrEqualTo(560));
      expect(navRect.center.dx, closeTo(800, 1));

      await tester.tap(find.byKey(const Key('airqr-bottom-nav-item-4')));
      await tester.pump();
      expect(
        tester
            .widget<SettingsPage>(
              find.byType(SettingsPage, skipOffstage: false),
            )
            .isActive,
        isTrue,
      );

      await tester.tap(find.byKey(const Key('airqr-bottom-nav-item-3')));
      await tester.pump();
      expect(
        tester
            .widget<HistoryPage>(find.byType(HistoryPage, skipOffstage: false))
            .isActive,
        isTrue,
      );
    },
  );

  testWidgets('reselecting a tab only backs out of its own detail view', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.binding.setSurfaceSize(const Size(390, 844));
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    const cameraChannel = MethodChannel('flutter_lite_camera');
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(cameraChannel, (call) async {
      if (call.method == 'getDeviceList') return <String>[];
      throw MissingPluginException();
    });
    addTearDown(() => messenger.setMockMethodCallHandler(cameraChannel, null));
    var backCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MainPage(
          buildScannerPage:
              ({required settingsChangedNotifier, required isActive}) =>
                  StatefulBuilder(
                    builder: (context, setState) => backCount == 0
                        ? NoteViewerScaffold(
                            filename: 'note.txt',
                            content: 'AirQR',
                            onBack: () => setState(() => backCount++),
                          )
                        : const Text('Ready to scan'),
                  ),
        ),
      ),
    );
    Future<void> tapTab(int index) async {
      await tester.tap(find.byKey(Key('airqr-bottom-nav-item-$index')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pump();
    }

    await tapTab(4);
    await tester.tap(find.text('Synchronization'));
    await tester.pump();
    expect(find.byKey(const Key('settings-detail-list')), findsOneWidget);
    await tapTab(4);
    expect(find.byKey(const Key('settings-menu-list')), findsOneWidget);
    await tapTab(2);
    expect(find.byKey(const Key('note_view')), findsOneWidget);
    await tapTab(2);
    expect(find.text('Ready to scan'), findsOneWidget);
    await tapTab(2);
    expect(backCount, 1);
  });

  testWidgets('MainPage content extends behind the floating bottom nav', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.binding.setSurfaceSize(const Size(390, 844));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MainPage(
          buildScannerPage:
              ({required settingsChangedNotifier, required isActive}) =>
                  Builder(
                    builder: (context) => Text(
                      '${MediaQuery.paddingOf(context).bottom}',
                      key: const Key('scanner-bottom-padding'),
                    ),
                  ),
        ),
      ),
    );

    final pageStackRect = tester.getRect(
      find.byKey(const Key('airqr-page-stack')),
    );
    final navRect = tester.getRect(find.byKey(const Key('airqr-bottom-nav')));
    expect(pageStackRect.bottom, 844);
    expect(pageStackRect.bottom, greaterThan(navRect.top));
    expect(find.text('0.0'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('MainPage tells pages how much room the bottom nav covers', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(402, 874);
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MainPage(
          buildScannerPage:
              ({required settingsChangedNotifier, required isActive}) =>
                  Builder(
                    builder: (context) => Text(
                      '${AirQrNavInsets.bottomClearanceOf(context)}',
                      key: const Key('scanner-nav-clearance'),
                    ),
                  ),
        ),
      ),
    );

    final navRect = tester.getRect(find.byKey(const Key('airqr-bottom-nav')));
    final clearance = double.parse(
      tester.widget<Text>(find.byKey(const Key('scanner-nav-clearance'))).data!,
    );
    expect(clearance, closeTo(874 - navRect.top, 0.5));
    expect(tester.takeException(), isNull);
  });

  testWidgets('Sync fields stay reachable as the keyboard changes height', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(390, 844);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    tester.view.padding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues(<String, Object>{
      'airqr_sync_settings': '{"enabled":true}',
    });
    FlutterSecureStorage.setMockInitialValues(<String, String>{});

    const cameraChannel = MethodChannel('flutter_lite_camera');
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(cameraChannel, (call) async {
      if (call.method == 'getDeviceList') return <String>[];
      throw MissingPluginException();
    });
    addTearDown(() => messenger.setMockMethodCallHandler(cameraChannel, null));

    Future<void> pumpKeyboardLayout() async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pump();
    }

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        theme: ThemeData(platform: TargetPlatform.iOS),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MainPage(
          buildScannerPage:
              ({required settingsChangedNotifier, required isActive}) =>
                  const SizedBox.shrink(),
        ),
      ),
    );
    await tester.tap(find.byKey(const Key('airqr-bottom-nav-item-4')));
    await pumpKeyboardLayout();
    expect(find.byKey(const Key('settings-menu-list')), findsOneWidget);
    await tester.tap(find.text('Synchronization'));
    await pumpKeyboardLayout();

    final details = find.byKey(const Key('settings-detail-list'));
    final fields = find.descendant(
      of: details,
      matching: find.byType(TextField),
    );
    expect(fields, findsNWidgets(4));
    expect(tester.widget<TextField>(fields.last).enabled, isFalse);
    final nav = find.byKey(const Key('airqr-bottom-nav'));
    final navElement = tester.element(nav);
    final navRect = tester.getRect(nav);

    const values = ['https://example.test', 'airqr-user', 'test-password'];
    for (var index = 0; index < values.length; index++) {
      final field = fields.at(index);
      await tester.ensureVisible(field);
      await tester.showKeyboard(field);

      for (final inset in [1.0, 80.0, 300.0, 420.0]) {
        tester.view.viewInsets = FakeViewPadding(bottom: inset);
        tester.view.padding = FakeViewPadding(
          bottom: (34 - inset).clamp(0, 34),
        );
        await pumpKeyboardLayout();
        expect(tester.getRect(details).bottom, 844);
        expect(tester.getRect(field).bottom, lessThanOrEqualTo(844 - inset));
        expect(find.byType(AirQrBottomNav), findsOneWidget);
        expect(tester.element(nav), same(navElement));
        expect(tester.getRect(nav), navRect);
      }

      await tester.enterText(field, values[index]);
      await pumpKeyboardLayout();
      expect(tester.getRect(field).bottom, lessThanOrEqualTo(844 - 420));
      expect(tester.widget<TextField>(field).controller?.text, values[index]);

      FocusManager.instance.primaryFocus?.unfocus();
      tester.view.resetViewInsets();
      tester.view.padding = const FakeViewPadding(bottom: 34);
      await pumpKeyboardLayout();
      expect(find.byType(AirQrBottomNav), findsOneWidget);
      expect(tester.getRect(nav), navRect);
    }

    for (var index = 0; index < values.length; index++) {
      expect(
        tester.widget<TextField>(fields.at(index)).controller?.text,
        values[index],
      );
    }
    expect(tester.widget<TextField>(fields.at(2)).obscureText, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('compact destinations expose one selected button semantic', (
    tester,
  ) async {
    var selectedIndex = -1;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: AirQrBottomNav(
            currentIndex: 2,
            onTap: (index) => selectedIndex = index,
            items: navItems,
          ),
        ),
      ),
    );

    final node = tester.getSemantics(
      find.byKey(const Key('airqr-bottom-nav-item-2')),
    );
    expect(node.label, 'Scanner');
    expect(node.flagsCollection.isButton, isTrue);
    expect(node.flagsCollection.isSelected, Tristate.isTrue);
    expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isTrue);

    node.owner!.performAction(node.id, SemanticsAction.tap);
    await tester.pump();
    expect(selectedIndex, 2);

    selectedIndex = -1;
    for (var index = 0; index < 3; index++) {
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    }
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pump();
    expect(selectedIndex, 2);
  });

  testWidgets('compact navigation honors reduced motion', (tester) async {
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(disableAnimations: true),
        child: MaterialApp(
          home: Scaffold(
            bottomNavigationBar: AirQrBottomNav(
              currentIndex: 0,
              onTap: (_) {},
              items: navItems,
            ),
          ),
        ),
      ),
    );

    final indicator = tester.widget<AnimatedPositioned>(
      find.ancestor(
        of: find.byKey(const Key('airqr-bottom-nav-active-indicator')),
        matching: find.byType(AnimatedPositioned),
      ),
    );
    expect(indicator.duration, Duration.zero);
  });

  testWidgets('compact navigation tolerates large text without overflow', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.binding.setSurfaceSize(const Size(390, 800));
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(textScaler: TextScaler.linear(2)),
        child: MaterialApp(
          home: Scaffold(
            bottomNavigationBar: AirQrBottomNav(
              currentIndex: 0,
              onTap: (_) {},
              items: navItems,
            ),
          ),
        ),
      ),
    );

    final selectedItem = find.byKey(const Key('airqr-bottom-nav-item-0'));
    final labelFinder = find.descendant(
      of: selectedItem,
      matching: find.text('Encodeur'),
    );
    final indicatorRect = tester.getRect(
      find.byKey(const Key('airqr-bottom-nav-active-indicator')),
    );
    final labelRect = tester.getRect(labelFinder);
    final iconRect = tester.getRect(
      find.descendant(of: selectedItem, matching: find.byType(AirQrIcon)),
    );
    expect(labelRect.top, greaterThanOrEqualTo(indicatorRect.top));
    expect(labelRect.bottom, lessThanOrEqualTo(indicatorRect.bottom));
    expect(indicatorRect.contains(iconRect.topLeft), isTrue);
    expect(indicatorRect.contains(iconRect.bottomRight), isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('MyApp starts without a legacy native error surface', (
    tester,
  ) async {
    await tester.pumpWidget(
      MyApp(
        buildScannerPage:
            ({required settingsChangedNotifier, required isActive}) {
              return const SizedBox.shrink();
            },
      ),
    );

    expect(find.text('Native Library Init Failed'), findsNothing);
  });

  test('AirQR themes use the same Manrope display font as the web app', () {
    expect(buildAirQrLightTheme().textTheme.bodyMedium?.fontFamily, 'Manrope');
    expect(buildAirQrDarkTheme().textTheme.bodyMedium?.fontFamily, 'Manrope');
  });
}
