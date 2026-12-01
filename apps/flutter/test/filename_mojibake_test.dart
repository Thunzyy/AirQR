import 'package:airqr_mobile/filename_mojibake.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('repairMojibakeFilename', () {
    test('repairs UTF-8 read as Latin-1', () {
      expect(repairMojibakeFilename('EchÃ©ancier.pdf'), 'Echéancier.pdf');
    });

    test('repairs decomposed accents read as Latin-1', () {
      expect(
        repairMojibakeFilename('EcheÌ\u0081ancier.pdf'),
        'Echéancier.pdf',
      );
    });

    test('repairs UTF-8 read as Windows-1252', () {
      expect(repairMojibakeFilename('lâ€™offre.pdf'), 'l’offre.pdf');
    });

    test('repairs double mojibake', () {
      expect(
        repairMojibakeFilename('EchÃ\u0083Â©ancier.pdf'),
        'Echéancier.pdf',
      );
    });

    test('keeps correct and ASCII names', () {
      for (final name in <String>[
        'report.pdf',
        'Echéancier.pdf',
        'café.txt',
        'Ärger über ß.pdf',
        '日本語.txt',
        '\u{1f4c4} résumé.docx',
        '',
      ]) {
        expect(repairMojibakeFilename(name), name);
      }
    });
  });
}
