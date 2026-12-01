import 'dart:convert';

/// Most mojibake is a single wrong decode; allow a couple of nested ones.
const int _maxRepairPasses = 3;

/// Windows-1252 assigns printable characters to bytes 0x80..0x9F.
const Map<int, int> _windows1252Bytes = <int, int>{
  0x20AC: 0x80,
  0x201A: 0x82,
  0x0192: 0x83,
  0x201E: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02C6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8A,
  0x2039: 0x8B,
  0x0152: 0x8C,
  0x017D: 0x8E,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201C: 0x93,
  0x201D: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02DC: 0x98,
  0x2122: 0x99,
  0x0161: 0x9A,
  0x203A: 0x9B,
  0x0153: 0x9C,
  0x017E: 0x9E,
  0x0178: 0x9F,
};

/// Returns [name] with UTF-8-read-as-Latin-1 mojibake undone, or [name]
/// unchanged when it is not such mojibake.
///
/// Files can reach AirQR named `EchÃ©ancier.pdf` (for `Echéancier.pdf`) when a
/// browser or mail client decoded a UTF-8 `Content-Disposition` as Latin-1.
/// A name is only rewritten when every character maps back to one Latin-1 /
/// Windows-1252 byte and those bytes form valid UTF-8 containing at least one
/// multi-byte sequence, so real names such as `café.txt` stay untouched.
///
/// Mirrors `repair_mojibake_filename` in `packages/airqr-core/src/filename.rs`.
String repairMojibakeFilename(String name) {
  var current = name;
  for (var pass = 0; pass < _maxRepairPasses; pass++) {
    final repaired = _undoLatin1Decode(current);
    if (repaired == null) break;
    current = repaired;
  }
  return current;
}

String? _undoLatin1Decode(String text) {
  final bytes = <int>[];
  var hasNonAscii = false;
  for (final rune in text.runes) {
    final byte = rune <= 0xFF ? rune : _windows1252Bytes[rune];
    if (byte == null) return null;
    if (byte >= 0x80) hasNonAscii = true;
    bytes.add(byte);
  }
  if (!hasNonAscii) return null;
  try {
    return utf8.decode(bytes);
  } on FormatException {
    return null;
  }
}
