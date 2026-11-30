import 'package:flutter/widgets.dart';

/// Space the floating bottom navigation takes at the bottom of the screen.
///
/// The app shell removes the bottom padding from its pages (the navigation
/// floats over them), so a page that pins content to the bottom has no way to
/// know how much room the navigation covers. The shell provides it here,
/// measured with the real device inset.
class AirQrNavInsets extends InheritedWidget {
  /// Distance from the bottom of the screen to the top of the navigation.
  final double bottomClearance;

  const AirQrNavInsets({
    super.key,
    required this.bottomClearance,
    required super.child,
  });

  /// The clearance from the nearest shell, or 0 outside the app shell.
  static double bottomClearanceOf(BuildContext context) {
    return context
            .dependOnInheritedWidgetOfExactType<AirQrNavInsets>()
            ?.bottomClearance ??
        0;
  }

  @override
  bool updateShouldNotify(AirQrNavInsets oldWidget) =>
      bottomClearance != oldWidget.bottomClearance;
}
