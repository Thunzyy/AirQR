import 'dart:io';
import 'package:http/http.dart' as http;
import 'sync_headers.dart';

/// Use the strict transport for protected API requests, including debug builds.
class SyncHttpClient extends http.BaseClient {
  final http.Client _client;
  final String address;
  SyncHttpClient(this._client, this.address);

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    final server = Uri.parse(address.trim());
    final prefix = server.path.replaceFirst(RegExp(r'/+$'), '');
    if (server.origin != request.url.origin ||
        !request.url.path.startsWith('$prefix/api/')) {
      throw const FormatException('Unexpected sync endpoint');
    }
    request.followRedirects = false;
    request.headers.addAll(SyncHeaders.forServer(address));
    return _client.send(request);
  }
}

/// WebSocket.connect uses openUrl for its upgrade. A redirect could otherwise
/// forward non-standard authentication headers to a different server.
class SyncHandshakeClient implements HttpClient {
  late final _client = HttpClient();

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async {
    final request = await _client.openUrl(method, url);
    request.followRedirects = false;
    return request;
  }

  @override
  void close({bool force = false}) => _client.close(force: force);

  @override
  Never noSuchMethod(Invocation invocation) =>
      throw UnsupportedError('Only WebSocket upgrades are supported');
}
