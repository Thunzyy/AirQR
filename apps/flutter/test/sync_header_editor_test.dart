import 'package:airqr_mobile/l10n/app_localizations.dart';
import 'package:airqr_mobile/sync_header_editor.dart';
import 'package:airqr_mobile/sync_headers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('Apply and remove custom headers on a narrow phone', (
    tester,
  ) async {
    const address = 'https://proxy.example';
    addTearDown(SyncHeaders.clear);
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      const MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: Scaffold(
          body: SingleChildScrollView(
            child: SyncHeaderEditor(address: address),
          ),
        ),
      ),
    );
    Future<void> tap(String label) async {
      await tester.ensureVisible(find.text(label));
      await tester.pumpAndSettle();
      await tester.tap(find.text(label));
      await tester.pumpAndSettle();
    }

    await tap('HTTP headers');
    await tap('Add header');
    final fields = find.byType(TextFormField);
    expect(fields, findsNWidgets(4));
    expect(
      tester
          .widgetList<TextField>(find.byType(TextField))
          .where((field) => field.obscureText),
      hasLength(2),
    );
    await tester.enterText(fields.at(0), 'X-Client-Id');
    await tester.enterText(fields.at(2), 'X-Access-Token');
    await tester.enterText(fields.at(1), 'client');
    await tester.enterText(fields.at(3), 'secret');
    await tap('Apply');
    expect(SyncHeaders.forServer(address), {
      'X-Client-Id': 'client',
      'X-Access-Token': 'secret',
    });
    await tap('HTTP headers');
    expect(SyncHeaders.forServer(address), isEmpty);
    expect(fields, findsNothing);
  });
}
