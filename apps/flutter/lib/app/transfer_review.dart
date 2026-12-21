import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:in_app_review/in_app_review.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Tracks foreground use across tabs and sessions. Only a confirmed transfer
/// can trigger a request, never a timer or an app lifecycle event.
class TransferReview extends StatefulWidget {
  const TransferReview({super.key, required this.child});

  final Widget child;

  static void onSuccess(
    BuildContext context, {
    required bool Function() isCurrent,
  }) {
    final tracker = context.findAncestorStateOfType<_TransferReviewState>();
    if (tracker == null) return;
    final route = ModalRoute.of(context);
    unawaited(
      tracker._tryRequest(
        () => context.mounted && (route?.isCurrent ?? true) && isCurrent(),
      ),
    );
  }

  @override
  State<TransferReview> createState() => _TransferReviewState();
}

class _TransferReviewState extends State<TransferReview>
    with WidgetsBindingObserver {
  static const _usageKey = 'review.foregroundMs';
  static const _requestedKey = 'review.requested';
  static const _threshold = Duration(hours: 1);

  final _watch = WidgetsBinding.instance.samplingClock.stopwatch();
  SharedPreferences? _prefs;
  int _previousMs = 0;
  Timer? _checkpoint;
  bool _pending = false;
  int _session = 0;

  @override
  void initState() {
    super.initState();
    if (kIsWeb ||
        !const {
          TargetPlatform.android,
          TargetPlatform.iOS,
          TargetPlatform.macOS,
        }.contains(defaultTargetPlatform)) {
      return;
    }

    WidgetsBinding.instance.addObserver(this);
    if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
      _watch.start();
    }
    unawaited(_restore());
  }

  Future<void> _restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_requestedKey) == true) {
        _watch.stop();
        return;
      }
      _previousMs = prefs.getInt(_usageKey) ?? 0;
      _prefs = prefs;
      if (_watch.isRunning) {
        _startCheckpoints();
      } else {
        await _save();
      }
    } catch (_) {
      // A preferences failure must not affect a transfer.
    }
  }

  void _startCheckpoints() {
    if (_prefs == null || _usageMs >= _threshold.inMilliseconds) return;
    _checkpoint ??= Timer.periodic(
      const Duration(minutes: 1),
      (_) => unawaited(_save()),
    );
  }

  int get _usageMs => _previousMs + _watch.elapsedMilliseconds;

  Future<void> _save() async {
    final prefs = _prefs;
    if (prefs == null) return;
    final ms = _usageMs.clamp(0, _threshold.inMilliseconds);
    if (ms == _threshold.inMilliseconds) _stopCheckpoints();
    if (prefs.getInt(_usageKey) == ms) return;
    try {
      await prefs.setInt(_usageKey, ms);
    } catch (_) {
      // Best effort, including when the app is being suspended.
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _watch.start();
      _startCheckpoints();
    } else if (_watch.isRunning) {
      _session++;
      _watch.stop();
      _stopCheckpoints();
      unawaited(_save());
    }
  }

  void _stopCheckpoints() {
    _checkpoint?.cancel();
    _checkpoint = null;
  }

  Future<void> _tryRequest(bool Function() isCurrent) async {
    final prefs = _prefs;
    if (prefs == null ||
        _pending ||
        !_watch.isRunning ||
        _usageMs < _threshold.inMilliseconds ||
        !isCurrent()) {
      return;
    }

    _pending = true;
    final session = _session;
    bool stillVisible() => mounted && session == _session && isCurrent();
    try {
      // Paint the result first. A new scan, tab change or backgrounding
      // while the store checks availability invalidates this opportunity.
      await WidgetsBinding.instance.endOfFrame;
      final review = InAppReview.instance;
      if (!stillVisible()) return;
      if (!await review.isAvailable() || !stillVisible()) return;
      await review.requestReview();
      // The store does not report whether it actually showed the dialog.
      _prefs = null;
      _stopCheckpoints();
      await prefs.setBool(_requestedKey, true);
    } catch (_) {
      // No store redirect. A failed native call can retry on a later success.
    } finally {
      _pending = false;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    didChangeAppLifecycleState(AppLifecycleState.detached);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
