import 'package:airqr_mobile/src/rust/api/live.dart';
import 'package:airqr_mobile/src/rust/api/simple.dart';
import 'package:airqr_mobile/src/rust/frb_generated.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:zxing2/qrcode.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const path = String.fromEnvironment('AIRQR_NATIVE_LIBRARY');
  setUpAll(() async {
    if (path.isNotEmpty) {
      await RustLib.init(externalLibrary: ExternalLibrary.open(path));
    }
  });

  for (final layers in [2, 3, 4]) {
    test(
      'live QR recovers missing data with $layers layers on JPEG and desktop RGB',
      () async {
        final data = Uint8List.fromList(List.generate(4900, (i) => i % 251));
        final source = await LiveEncoder.create(
          name: 'live.bin',
          data: data,
          size: 800,
          ecc: 'LOW',
          compress: false,
          layers: layers,
        );
        addTearDown(source.dispose);
        await resetDecoder();
        DecodeStatus? result;
        for (var i = 0; i < 8 && result?.status != 'Completed'; i++) {
          final frame = await source.nextFrame();
          final w = frame.first;
          final h = w + 4;
          final image = img.Image.fromBytes(
            width: w,
            height: h,
            bytes: frame.buffer,
            bytesOffset: frame.offsetInBytes + 1,
            numChannels: 4,
          );
          final scaled = img.copyResize(
            image,
            width: w * 6,
            height: h * 6,
            interpolation: img.Interpolation.nearest,
          );
          final jpg = img.encodeJpg(scaled, quality: 80);
          final pixels = Int32List(scaled.width * scaled.height);
          for (final p in img.decodeJpg(jpg)!) {
            pixels[p.y * scaled.width + p.x] =
                0xff000000 | p.r.toInt() << 16 | p.g.toInt() << 8 | p.b.toInt();
          }
          final code = QRCodeReader().decode(
            BinaryBitmap(
              HybridBinarizer(
                RGBLuminanceSource(scaled.width, scaled.height, pixels),
              ),
            ),
          );
          final segments =
              code.resultMetadata[ResultMetadataType.byteSegments]
                  as List<Int8List>;
          final base = Uint8List.sublistView(segments.single);
          final extras = await decodeLiveColor(jpeg: jpg, base: base);
          expect(extras, hasLength(layers - 1));
          final desktop = await decodeLiveRgb(
            rgb: scaled.getBytes(order: img.ChannelOrder.rgb),
            width: scaled.width,
            height: scaled.height,
            base: base,
          );
          expect(desktop, extras);
          for (final packet in [if (i > 0) base, ...extras]) {
            result = await processChunk(data: packet);
            if (result.status == 'Completed') break;
            expect(result.status, 'Progress');
          }
        }
        expect(result?.status, 'Completed');
        expect(result?.fileData, data);
      },
      skip: path.isEmpty,
    );
  }
}
