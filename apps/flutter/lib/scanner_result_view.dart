import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path/path.dart' as p;

import 'airqr_icon.dart';
import 'airqr_theme.dart';
import 'app/nav_insets.dart';
import 'app/tab_back.dart';
import 'l10n/app_localizations.dart';
import 'note_view.dart';

class ScannerResultView extends StatelessWidget {
  final Color primaryColor;
  final Color successColor;
  final String filename;
  final String? sizeLabel;
  final String? durationLabel;
  final String? subtitle;
  final String? previewPath;
  final bool isNote;
  final String? noteContent;
  final bool canDownload;
  final bool isSaving;
  final VoidCallback onDownload;
  final VoidCallback? onCopy;
  final VoidCallback onClose;

  const ScannerResultView({
    super.key,
    required this.primaryColor,
    required this.successColor,
    required this.filename,
    required this.sizeLabel,
    required this.durationLabel,
    required this.subtitle,
    this.previewPath,
    this.isNote = false,
    this.noteContent,
    required this.canDownload,
    required this.isSaving,
    required this.onDownload,
    this.onCopy,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;

    if (isNote && noteContent != null) {
      return NoteViewerScaffold(
        filename: filename,
        content: noteContent!,
        onBack: onClose,
        toolbarActions: [
          NoteToolbarButton(
            key: const Key('scanner_note_copy_button'),
            iconName: 'content_copy',
            label: l10n.common_copy,
            onPressed: onCopy ?? () {},
          ),
          NoteToolbarIconButton(
            key: const Key('scanner_note_close_button'),
            iconName: 'close',
            tooltip: l10n.common_close,
            onPressed: onClose,
          ),
        ],
        footerTrailing: TextButton.icon(
          onPressed: onClose,
          style: TextButton.styleFrom(
            foregroundColor: AirQrTheme.textSecondary(context),
          ),
          icon: const AirQrIcon('qr_code_scanner', size: 14),
          label: Text(
            l10n.scanner_scanAnother,
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
        ),
      );
    }

    return TabBackAction(onBack: onClose, child: _buildFileResult(context));
  }

  Widget _buildFileResult(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final navClearance = AirQrNavInsets.bottomClearanceOf(context);
    return Scaffold(
      backgroundColor: AirQrTheme.background(context),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final textScaler = MediaQuery.textScalerOf(context);
                  final useCompactActions =
                      constraints.maxWidth <= 360 && textScaler.scale(14) >= 24;
                  final actionWidth = useCompactActions ? 48.0 : 96.0;

                  // Full width: a Stack sizes to its non-positioned child, so
                  // a short title would otherwise pull both actions inward.
                  return ConstrainedBox(
                    constraints: BoxConstraints(
                      minWidth: constraints.maxWidth,
                      minHeight: 48,
                    ),
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        Padding(
                          padding: EdgeInsets.symmetric(
                            horizontal: actionWidth,
                          ),
                          // Like the web clamp(): shrink rather than wrap
                          // when large text leaves no room.
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              isNote
                                  ? l10n.scanner_noteReceived
                                  : l10n.scanner_resultTitle,
                              key: const Key('scanner_result_header_title'),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.titleLarge
                                  ?.copyWith(
                                    color: AirQrTheme.textPrimary(context),
                                  ),
                            ),
                          ),
                        ),
                        Positioned(
                          left: 0,
                          top: 0,
                          bottom: 0,
                          width: actionWidth,
                          child: Align(
                            alignment: Alignment.centerLeft,
                            child: Semantics(
                              label: l10n.common_back,
                              button: true,
                              enabled: true,
                              onTap: onClose,
                              excludeSemantics: true,
                              // Same round back button as the web app.
                              child: IconButton(
                                key: const Key('scanner_result_back_button'),
                                onPressed: onClose,
                                padding: EdgeInsets.zero,
                                constraints: const BoxConstraints.tightFor(
                                  width: 46,
                                  height: 46,
                                ),
                                style: IconButton.styleFrom(
                                  foregroundColor: AirQrTheme.textPrimary(
                                    context,
                                  ),
                                  backgroundColor: AirQrTheme.backSurface(
                                    context,
                                  ),
                                  side: BorderSide(
                                    color: AirQrTheme.controlBorder(context),
                                  ),
                                  shape: const CircleBorder(),
                                  tapTargetSize:
                                      MaterialTapTargetSize.shrinkWrap,
                                ),
                                icon: AirQrIcon(
                                  'arrow_back',
                                  size: 25,
                                  color: AirQrTheme.textPrimary(context),
                                ),
                              ),
                            ),
                          ),
                        ),
                        Positioned(
                          right: 0,
                          top: 0,
                          bottom: 0,
                          width: actionWidth,
                          child: Center(
                            child: useCompactActions
                                ? Semantics(
                                    label: l10n.common_close,
                                    button: true,
                                    enabled: true,
                                    onTap: onClose,
                                    excludeSemantics: true,
                                    child: IconButton(
                                      key: const Key(
                                        'scanner_result_close_button',
                                      ),
                                      onPressed: onClose,
                                      icon: AirQrIcon(
                                        'close',
                                        color: AirQrTheme.textSecondary(
                                          context,
                                        ),
                                      ),
                                    ),
                                  )
                                : SizedBox(
                                    width: actionWidth,
                                    height: 48,
                                    child: TextButton(
                                      key: const Key(
                                        'scanner_result_close_button',
                                      ),
                                      onPressed: onClose,
                                      style: TextButton.styleFrom(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 4,
                                        ),
                                      ),
                                      child: Text(
                                        l10n.common_close,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          color: AirQrTheme.textSecondary(
                                            context,
                                          ),
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                  ),
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ),
            Expanded(
              child: SingleChildScrollView(
                // Web: pt-8 on the page plus py-8 around the icon; the
                // floating navigation covers the bottom in the app shell.
                padding: EdgeInsets.fromLTRB(
                  24,
                  64,
                  24,
                  navClearance > 0 ? navClearance + 16 : 24,
                ),
                child: Column(
                  children: [
                    ScannerResultPreview(
                      filename: filename,
                      previewPath: previewPath,
                      primaryColor: primaryColor,
                      successColor: successColor,
                    ),
                    const SizedBox(height: 40),
                    Text(
                      filename,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineSmall
                          ?.copyWith(
                            color: AirQrTheme.textPrimary(context),
                            fontSize: 24,
                            fontWeight: FontWeight.w700,
                            height: 1.25,
                          ),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      alignment: WrapAlignment.center,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      children: [
                        if (sizeLabel != null)
                          Text(sizeLabel!, style: _metaStyle(context)),
                        if (sizeLabel != null && durationLabel != null)
                          Container(
                            width: 4,
                            height: 4,
                            decoration: BoxDecoration(
                              color: AirQrTheme.divider(context),
                              shape: BoxShape.circle,
                            ),
                          ),
                        if (durationLabel != null)
                          Text(durationLabel!, style: _metaStyle(context)),
                      ],
                    ),
                    if (subtitle != null) ...[
                      const SizedBox(height: 8),
                      Text(
                        subtitle!,
                        textAlign: TextAlign.center,
                        style: _metaStyle(context),
                      ),
                    ],
                    const SizedBox(height: 32),
                    SizedBox(
                      width: double.infinity,
                      height: 56,
                      child: ElevatedButton.icon(
                        key: const Key('scanner_result_download_button'),
                        onPressed: isNote
                            ? onCopy
                            : (canDownload ? onDownload : null),
                        icon: isSaving
                            ? SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: AirQrTheme.primaryButtonForeground(
                                    context,
                                  ),
                                ),
                              )
                            : AirQrIcon(isNote ? 'content_copy' : 'download'),
                        label: Text(
                          isNote ? l10n.common_copy : l10n.common_download,
                          style: AirQrTypography.of(context).primaryAction,
                        ),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AirQrTheme.primaryButtonSurface(
                            context,
                          ),
                          foregroundColor: AirQrTheme.primaryButtonForeground(
                            context,
                          ),
                          disabledBackgroundColor: AirQrTheme.controlSurface(
                            context,
                          ),
                          disabledForegroundColor: AirQrTheme.textSecondary(
                            context,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(999),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: TextButton(
                        onPressed: onClose,
                        style: TextButton.styleFrom(
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          l10n.scanner_scanAgain,
                          style: AirQrTypography.of(context).primaryAction
                              .copyWith(
                                color: AirQrTheme.textSecondary(context),
                                fontSize: 16,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  TextStyle? _metaStyle(BuildContext context) =>
      Theme.of(context).textTheme.labelLarge?.copyWith(
        color: AirQrTheme.textSecondary(context),
        fontSize: 14,
        fontWeight: FontWeight.w500,
      );
}

/// "Scanned in 4.5s", as on the web result page.
String formatScanDuration(AppLocalizations l10n, double seconds) =>
    l10n.scanner_scannedIn(seconds.toStringAsFixed(1));

class ScannerResultPreview extends StatelessWidget {
  static const Color _webSuccessBadge = Color(0xFF10B981);

  final String filename;
  final String? previewPath;
  final Color primaryColor;
  final Color successColor;

  const ScannerResultPreview({
    super.key,
    required this.filename,
    required this.previewPath,
    required this.primaryColor,
    required this.successColor,
  });

  bool get _isImage {
    final extension = p.extension(filename).toLowerCase();
    return <String>{
      '.png',
      '.jpg',
      '.jpeg',
      '.webp',
      '.gif',
      '.bmp',
    }.contains(extension);
  }

  @override
  Widget build(BuildContext context) {
    final path = previewPath;
    final canRenderImage =
        path != null && path.isNotEmpty && _isImage && File(path).existsSync();

    if (canRenderImage) {
      return Container(
        key: const Key('scanner_result_preview'),
        constraints: const BoxConstraints(maxWidth: 360),
        padding: const EdgeInsets.all(1),
        decoration: BoxDecoration(
          color: AirQrTheme.card(context),
          borderRadius: AirQrRadii.panel,
          border: Border.all(color: AirQrTheme.controlBorder(context)),
        ),
        clipBehavior: Clip.antiAlias,
        child: AspectRatio(
          aspectRatio: 0.72,
          child: Image.file(
            File(path),
            key: const Key('scanner_result_image_preview'),
            fit: BoxFit.contain,
          ),
        ),
      );
    }

    // Web: h-32 w-32 rounded-[32px] tile, folder_zip at 64px, and an
    // emerald badge at -bottom-2 -right-2 with a 4px card-coloured ring.
    return SizedBox(
      width: 136,
      height: 136,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Container(
            key: const Key('scanner_result_icon_box'),
            width: 128,
            height: 128,
            decoration: BoxDecoration(
              color: AirQrTheme.navActive(context),
              borderRadius: BorderRadius.circular(32),
              border: Border.all(color: AirQrTheme.controlBorder(context)),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x40000000),
                  blurRadius: 25,
                  offset: Offset(0, 20),
                  spreadRadius: -5,
                ),
              ],
            ),
            child: Center(
              child: AirQrIcon('folder_zip', size: 64, color: primaryColor),
            ),
          ),
          Positioned(
            right: 0,
            bottom: 0,
            child: Container(
              key: const Key('scanner_result_success_badge'),
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: _webSuccessBadge,
                shape: BoxShape.circle,
                border: Border.all(color: AirQrTheme.card(context), width: 4),
              ),
              child: const AirQrIcon('check', size: 14, color: Colors.white),
            ),
          ),
        ],
      ),
    );
  }
}
