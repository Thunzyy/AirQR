import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'airqr_icon.dart';
import 'airqr_theme.dart';
import 'l10n/app_localizations.dart';

@immutable
class QrColorMode {
  const QrColorMode({this.enabled = false, this.palette = 3});

  final bool enabled;
  final int palette;
  int get layers => enabled ? palette : 1;

  factory QrColorMode.read(SharedPreferences prefs) {
    final layers = (prefs.getInt('live_layers') ?? 1).clamp(1, 4);
    return QrColorMode(
      enabled: layers > 1,
      palette: layers > 1
          ? layers
          : (prefs.getInt('qr_palette') ?? 3).clamp(2, 4),
    );
  }

  Future<void> save() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt('live_layers', layers);
    await prefs.setInt('qr_palette', palette);
  }
}

/// One palette picker for the encoder and the settings tab.
class QrColorSettings extends StatelessWidget {
  const QrColorSettings({
    super.key,
    required this.mode,
    required this.onChanged,
  });

  final QrColorMode mode;
  final ValueChanged<QrColorMode> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final label = TextStyle(
      color: AirQrTheme.textPrimary(context),
      fontFamily: 'Manrope',
      fontSize: 14,
      fontWeight: FontWeight.w600,
    );
    return Column(
      children: [
        Row(
          children: [
            Expanded(
              child: Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(l10n.qr_color, style: label),
                  DecoratedBox(
                    decoration: BoxDecoration(
                      color: AirQrTheme.accentBlue.withValues(
                        alpha: AirQrTheme.isDark(context) ? 0.20 : 0.14,
                      ),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 2,
                      ),
                      child: Text(
                        l10n.qr_beta,
                        style: TextStyle(
                          color: AirQrTheme.accentText(context),
                          fontWeight: FontWeight.bold,
                          fontSize: 11,
                          height: 16 / 11,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Switch(
              key: const Key('encoder-color-switch'),
              value: mode.enabled,
              onChanged: (enabled) => onChanged(
                QrColorMode(enabled: enabled, palette: mode.palette),
              ),
            ),
          ],
        ),
        if (mode.enabled)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Flexible(child: Text(l10n.qr_palette, style: label)),
              const SizedBox(width: 8),
              Flexible(
                flex: 2,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: BoxDecoration(
                    color: AirQrTheme.controlSurface(context),
                    borderRadius: BorderRadius.circular(24),
                  ),
                  child: DropdownButton<int>(
                    key: const Key('encoder-color-palette'),
                    value: mode.palette,
                    icon: AirQrIcon(
                      'expand_more',
                      size: 18,
                      color: AirQrTheme.textSecondary(context),
                    ),
                    dropdownColor: AirQrTheme.card(context),
                    underline: const SizedBox.shrink(),
                    style: label,
                    items: [
                      for (int layers = 2; layers <= 4; layers++)
                        DropdownMenuItem(
                          value: layers,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text('${1 << layers} ${l10n.live_colors}'),
                          ),
                        ),
                    ],
                    onChanged: (layers) {
                      if (layers != null) {
                        onChanged(QrColorMode(enabled: true, palette: layers));
                      }
                    },
                  ),
                ),
              ),
            ],
          ),
      ],
    );
  }
}
