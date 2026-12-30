import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:airqr_mobile/settings_export_config_controller.dart';
import 'package:airqr_mobile/sync_headers.dart';
import 'package:airqr_mobile/sync_service.dart';
import 'package:airqr_mobile/sync_settings.dart';
import 'package:airqr_mobile/websocket_sync.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _LocalBinding extends AutomatedTestWidgetsFlutterBinding {
  @override
  bool get overrideHttpClient => false;
}

void main() {
  _LocalBinding();
  tearDown(SyncHeaders.clear);

  test('Access headers reject invalid drafts and stay on one origin', () {
    const url = 'https://proxy.example:8443';
    const rows = [MapEntry('X-Token', 'example')];
    for (final invalid in [
      'http://proxy.example',
      'https://u@proxy.example',
      'https://proxy.example?x=1',
    ]) {
      expect(SyncHeaders.apply(invalid, rows), isFalse);
    }
    for (final bad in [
      'Host',
      'Cookie',
      'Authorization',
      'X-API-Key',
      'X-AirQR-Device',
      'Sec-WebSocket-Key',
      'X-token',
      'X-Token\nFoo',
    ]) {
      expect(SyncHeaders.apply(url, [...rows, MapEntry(bad, 'bad')]), isFalse);
    }
    expect(
      SyncHeaders.apply(
        url,
        List.generate(9, (i) => MapEntry('X-$i', 'value')),
      ),
      isFalse,
    );
    expect(SyncHeaders.apply(url, rows), isTrue);
    expect(
      SyncHeaders.apply(url, [const MapEntry('X-Token', 'one\r\ntwo')]),
      isFalse,
    );
    expect(SyncHeaders.forServer('https://proxy.example'), isEmpty);
    expect(
      SyncHeaders.forServer('https://proxy.example:8443/')['X-Token'],
      'example',
    );
  });

  test(
    'Connection, export and WebSocket upgrade use protected origin only',
    () async {
      SharedPreferences.setMockInitialValues({
        'airqr_device_name': 'test',
        'airqr_device_id': 'device',
      });
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      final address = 'http://127.0.0.1:${server.port}';
      final settings = SyncSettings(
        enabled: true,
        serverUrl: address,
        username: 'user',
        password: 'test',
      );
      expect(
        SyncHeaders.apply(address, const [
          MapEntry('CF-Access-Client-Id', 'example'),
          MapEntry('CF-Access-Client-Secret', 'secret'),
        ]),
        isTrue,
      );
      expect(jsonEncode(settings.toJson()), isNot(contains('secret')));
      final seen = <String>[];
      final upgraded = Completer<void>();
      var redirect = false;
      server.listen((request) async {
        seen.add(request.uri.path);
        expect(request.headers.value('cf-access-client-id'), 'example');
        expect(request.headers.value('cf-access-client-secret'), 'secret');
        if (WebSocketTransformer.isUpgradeRequest(request)) {
          final socket = await WebSocketTransformer.upgrade(request);
          socket.listen((Object? message) {
            expect(message.toString(), isNot(contains('secret')));
            socket.add('{"type":"welcome","clientId":"test"}');
            upgraded.complete();
          });
          return;
        }
        expect(request.headers.value('authorization'), settings.authHeader);
        await request.drain<void>();
        if (redirect) {
          await request.response.redirect(Uri.parse('$address/elsewhere'));
          return;
        }
        request.response.write(
          request.uri.path == '/api/history' ? '[]' : '{"enabled":true}',
        );
        await request.response.close();
      });
      expect((await SyncService.testConnection(settings)).success, isTrue);
      final export = SettingsExportConfigController();
      expect((await export.load(settings)).enabled, isTrue);
      await export.save(settings, {'enabled': true});
      final ws = WebSocketSyncService.instance;
      addTearDown(ws.disconnect);
      await ws.connect(settings);
      await upgraded.future.timeout(const Duration(seconds: 5));
      redirect = true;
      await expectLater(export.load(settings), throwsException);
      expect(seen, [
        '/api/history',
        '/api/config/export',
        '/api/config/export',
        '/api/v1/ws/events',
        '/api/config/export',
      ]);
    },
  );
}
