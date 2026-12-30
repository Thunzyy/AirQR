import 'package:flutter/material.dart';
import 'l10n/app_localizations.dart';
import 'sync_headers.dart';

class SyncHeaderEditor extends StatefulWidget {
  final String address;
  final VoidCallback? onApplied;
  const SyncHeaderEditor({super.key, required this.address, this.onApplied});

  @override
  State<SyncHeaderEditor> createState() => _SyncHeaderEditorState();
}

class _Header {
  String name, value;
  _Header([this.name = '', this.value = '']);
}

class _SyncHeaderEditorState extends State<SyncHeaderEditor> {
  late final rows = [
    for (final entry in SyncHeaders.forServer(widget.address).entries)
      _Header(entry.key, entry.value),
  ];
  String notice = '';

  AppLocalizations get l10n => AppLocalizations.of(context)!;

  void apply() {
    final ok = SyncHeaders.apply(widget.address, [
      for (final row in rows) MapEntry(row.name, row.value),
    ]);
    setState(
      () => notice = ok
          ? l10n.settings_headersApplied
          : l10n.settings_headersInvalid,
    );
    if (ok) widget.onApplied?.call();
  }

  void edit(VoidCallback update) => setState(() {
    update();
    notice = '';
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwitchListTile.adaptive(
          contentPadding: EdgeInsets.zero,
          title: Text(
            l10n.settings_httpHeaders,
            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
          ),
          value: rows.isNotEmpty,
          onChanged: (enabled) {
            if (enabled) {
              edit(() => rows.add(_Header()));
            } else {
              edit(rows.clear);
              SyncHeaders.clear();
              widget.onApplied?.call();
            }
          },
        ),
        if (rows.isNotEmpty) ...[
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              TextButton(
                onPressed: () => edit(() {
                  rows
                    ..clear()
                    ..add(_Header('CF-Access-Client-Id'))
                    ..add(_Header('CF-Access-Client-Secret'));
                }),
                child: const Text('Cloudflare Access'),
              ),
              TextButton(
                onPressed: rows.length < SyncHeaders.limit
                    ? () => edit(() => rows.add(_Header()))
                    : null,
                child: Text(l10n.settings_addHeader),
              ),
            ],
          ),
          for (final row in rows)
            Padding(
              key: ObjectKey(row),
              padding: const EdgeInsets.only(top: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  TextFormField(
                    initialValue: row.name,
                    autocorrect: false,
                    enableSuggestions: false,
                    maxLength: 64,
                    decoration: InputDecoration(
                      labelText: l10n.settings_headerName,
                      hintText: 'X-Access-Token',
                      counterText: '',
                    ),
                    onChanged: (value) => edit(() => row.name = value),
                  ),
                  const SizedBox(height: 12),
                  TextFormField(
                    initialValue: row.value,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    maxLength: 4096,
                    decoration: InputDecoration(
                      labelText: l10n.settings_headerValue,
                      counterText: '',
                    ),
                    onChanged: (value) => edit(() => row.value = value),
                  ),
                  if (rows.length > 1)
                    TextButton(
                      onPressed: () => edit(() => rows.remove(row)),
                      child: Text(l10n.settings_removeHeader),
                    ),
                ],
              ),
            ),
          const SizedBox(height: 10),
          FilledButton.tonal(
            onPressed: apply,
            child: Text(l10n.settings_applyHeaders),
          ),
          if (notice.isNotEmpty) Text(notice, textAlign: TextAlign.center),
        ],
      ],
    );
  }
}
