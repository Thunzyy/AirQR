import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'src/rust/api/live.dart';
import 'l10n/app_localizations.dart';

class LiveQrView extends StatefulWidget {
  const LiveQrView({
    super.key,
    required this.name,
    required this.data,
    required this.layers,
    required this.fps,
    required this.size,
    required this.ecc,
    required this.compress,
  });
  final String name, ecc;
  final int layers, fps, size;
  final Uint8List data;
  final bool compress;

  @override
  State<LiveQrView> createState() => _LiveQrViewState();
}

class _LiveQrViewState extends State<LiveQrView>
    with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  LiveEncoder? _source;
  ui.Image? _current, _ready;
  int _due = 0;
  bool _paused = false, _failed = false;

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_tick)..start();
    _prepare();
  }

  // At most one frame ahead. Let the display clock pace the Rust producer.
  Future<void> _prepare() async {
    try {
      final source =
          _source ??
          await LiveEncoder.create(
            name: widget.name,
            data: widget.data,
            size: widget.size,
            ecc: widget.ecc,
            compress: widget.compress,
            layers: widget.layers,
          );
      if (!mounted) {
        source.dispose();
        return;
      }
      _source = source;
      final frame = await source.nextFrame();
      if (!mounted) return;
      final width = frame.first;
      final pixels = Uint8List.sublistView(frame, 1);
      final result = Completer<ui.Image>();
      ui.decodeImageFromPixels(
        pixels,
        width,
        pixels.length ~/ (4 * width),
        ui.PixelFormat.rgba8888,
        result.complete,
      );
      final image = await result.future;
      if (mounted) {
        _ready = image;
      } else {
        image.dispose();
      }
    } catch (_) {
      if (mounted) {
        _ticker.stop();
        setState(() => _failed = true);
      }
    }
  }

  void _tick(Duration elapsed) {
    final now = elapsed.inMicroseconds;
    if (_ready == null || now < _due) return;
    final interval = 1000000 ~/ widget.fps;
    _due = (_due == 0 || now - _due >= interval ? now : _due) + interval;
    final old = _current;
    setState(() {
      _current = _ready;
      _ready = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => old?.dispose());
    _prepare();
  }

  @override
  void dispose() {
    _ticker.dispose();
    _ready?.dispose();
    _current?.dispose();
    _source?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: Center(
                child: _failed
                    ? Text(l10n.live_size)
                    : _current == null
                    ? const CircularProgressIndicator()
                    : SizedBox.expand(
                        child: RawImage(
                          image: _current,
                          fit: BoxFit.contain,
                          filterQuality: FilterQuality.none,
                        ),
                      ),
              ),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: [
                if (!_failed)
                  TextButton(
                    onPressed: () {
                      setState(() => _paused = !_paused);
                      if (_paused) {
                        _ticker.stop();
                      } else {
                        _due = 0;
                        _ticker.start();
                      }
                    },
                    child: Text(_paused ? l10n.live_resume : l10n.live_pause),
                  ),
                TextButton(
                  onPressed: () => Navigator.of(context).pop(),
                  child: Text(l10n.common_close),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
