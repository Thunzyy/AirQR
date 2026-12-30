/// Access headers only live for this process and one explicitly chosen origin.
class SyncHeaders {
  static String? _origin;
  static Map<String, String> _values = const {};
  static const limit = 8;
  static final _name = RegExp(r'^[a-zA-Z][a-zA-Z0-9_-]{0,63}$');
  static final _reserved = RegExp(
    r'^(?:host$|origin$|referer$|cookie|set-cookie|connection$|content-|accept$|authorization$|proxy-|sec-|access-control-|transfer-encoding$|x-api-key$|x-lumi-|x-airqr-|x-forwarded-|forwarded$|if-|range$|upgrade$|user-agent$|te$|trailer$|expect$)',
  );

  static String? origin(String address) {
    final url = Uri.tryParse(address.trim());
    if (url == null ||
        url.host.isEmpty ||
        url.userInfo.isNotEmpty ||
        url.hasQuery ||
        url.hasFragment) {
      return null;
    }
    final loopback = const ['localhost', '127.0.0.1', '::1'].contains(url.host);
    if (url.scheme != 'https' && !(url.scheme == 'http' && loopback)) {
      return null;
    }
    return url.origin;
  }

  static Map<String, String> forServer(String address) =>
      _origin != null && _origin == origin(address) ? _values : const {};

  static void clear() {
    _origin = null;
    _values = const {};
  }

  static bool apply(String address, List<MapEntry<String, String>> rows) {
    final target = origin(address);
    if (target == null || rows.isEmpty || rows.length > limit) return false;
    final names = <String>{};
    final headers = <String, String>{};
    for (final row in rows) {
      final name = row.key.trim();
      final value = row.value.trim();
      final lower = name.toLowerCase();
      if (!_name.hasMatch(name) ||
          _reserved.hasMatch(lower) ||
          !names.add(lower) ||
          value.isEmpty ||
          value.length > 4096 ||
          RegExp(r'[^ -~]').hasMatch(row.key + row.value)) {
        return false;
      }
      headers[name] = value;
    }
    _values = Map.unmodifiable(headers);
    _origin = target;
    return true;
  }
}
