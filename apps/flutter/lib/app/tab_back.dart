import 'package:flutter/widgets.dart';

/// Each page in the IndexedStack keeps its own back action while offstage.
class TabBackController {
  VoidCallback? _back;

  void reselect() => _back?.call();
}

class TabBackScope extends InheritedWidget {
  final TabBackController controller;

  const TabBackScope({
    super.key,
    required this.controller,
    required super.child,
  });

  @override
  bool updateShouldNotify(TabBackScope oldWidget) =>
      controller != oldWidget.controller;
}

class TabBackAction extends StatefulWidget {
  final VoidCallback onBack;
  final Widget child;

  const TabBackAction({super.key, required this.onBack, required this.child});

  @override
  State<TabBackAction> createState() => _TabBackActionState();
}

class _TabBackActionState extends State<TabBackAction> {
  TabBackController? _controller;

  void _back() => widget.onBack();

  void _detach() {
    if (_controller?._back == _back) _controller?._back = null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _detach();
    _controller = context
        .dependOnInheritedWidgetOfExactType<TabBackScope>()
        ?.controller;
    _controller?._back = _back;
  }

  @override
  void dispose() {
    _detach();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
