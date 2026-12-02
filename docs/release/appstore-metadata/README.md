# App Store metadata (iOS)

One folder per App Store Connect locale, fastlane `deliver` layout
(`<locale>/<field>.txt`). Check limits before pasting or uploading:

```powershell
python docs/release/appstore-metadata/check.py
```

## How storefronts pick a language

A storefront shows the localization that matches its language, otherwise the
**primary language**. Set the primary language to **English (U.S.)** so every
storefront without its own localization falls back to English instead of
French.

| Locale | Source text | Screenshots |
|---|---|---|
| en-US (primary), en-GB, en-AU, en-CA | English | `store-assets-2026-08/appstore/en/` |
| fr-FR, fr-CA | French | `store-assets-2026-08/appstore/fr/` |
| de-DE, es-ES, es-MX, it, nl-NL, pt-BR, ja | translated | fall back to the primary (English) set |

Description, keywords and screenshots are locked on a live version: they
change with a new version (1.1.1). Promotional text can be edited at any time.

## Rules

- No other mobile platform names in metadata (guideline 2.3.10); `check.py`
  rejects "Android" and "Google Play".
- Keywords: 100 bytes max (UTF-8), comma-separated, never the app name.
