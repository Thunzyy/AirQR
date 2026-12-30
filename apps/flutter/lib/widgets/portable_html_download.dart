import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../airqr_theme.dart';
import '../file_export.dart';
import '../l10n/app_localizations.dart';
import '../offline_web_server_controller.dart';

/// Export the bundled application without starting the local server.
Future<String?> savePortableHtml({FileExportPathPicker? pickSavePath}) async {
  final bytes = await rootBundle.load(OfflineWebServerController.assetPath);
  return saveBytesToDevice(
    data: Uint8List.sublistView(bytes),
    fileName: 'airqr-portable.html',
    pickSavePath: pickSavePath,
  );
}

class PortableHtmlDownload extends StatefulWidget {
  const PortableHtmlDownload({super.key});

  @override
  State<PortableHtmlDownload> createState() => _PortableHtmlDownloadState();
}

class _PortableHtmlDownloadState extends State<PortableHtmlDownload> {
  bool saving = false;

  Future<void> download() async {
    setState(() => saving = true);
    try {
      await savePortableHtml();
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.errors_fileSaveFailed),
        ),
      );
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: saving ? null : download,
    borderRadius: BorderRadius.circular(4),
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Text(
        AppLocalizations.of(context)!.downloadHtmlFile,
        style: TextStyle(
          fontWeight: FontWeight.w700,
          fontSize: 14,
          color: AirQrTheme.textPrimary(context),
          decoration: TextDecoration.underline,
        ),
      ),
    ),
  );
}
