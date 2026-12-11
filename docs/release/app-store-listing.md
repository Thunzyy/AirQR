# App Store listing - AirQR (iOS)

Prepared 2026-11-30 for the first App Store submission (build 1.1.0 (4)).
Primary language: French (fr-FR).

## App information

- Name: `AirQR`
- Subtitle: `Fichiers par QR codes animés`
- Primary category: Utilitaires. Secondary: Productivité.
- Content rights: no third-party content.
- Age rating: every questionnaire answer "No" (4+).

## Version page

Promotional text:

```text
Transférez fichiers, dossiers et notes d'un appareil à l'autre avec des QR codes animés. Sans compte, sans cloud, même hors ligne.
```

Description:

```text
AirQR transfère vos fichiers, dossiers et notes en les transformant en QR codes animés.

Choisissez un contenu, AirQR génère une animation de QR codes, puis scannez-la avec l'autre appareil pour reconstruire le fichier à l'identique. Aucun réseau n'est nécessaire entre les deux appareils : la caméra suffit.

Fonctions principales :
- QR codes animés pour fichiers, dossiers et notes ;
- scanner caméra qui reconstruit les contenus reçus ;
- reprise des scans incomplets ;
- historique local des transferts ;
- synchronisation optionnelle vers votre propre serveur.

Confidentialité : pas de compte, pas de publicité, pas de suivi. Les transferts restent sur vos appareils. La synchronisation est désactivée par défaut et n'utilise que le serveur que vous configurez.

AirQR fonctionne aussi sur ordinateur et dans le navigateur sur airqr.pgnrd.fr.
```

Keywords:

```text
qr,qr code,transfert,fichier,hors ligne,offline,air gap,partage,scanner,envoyer,sans internet
```

- Support URL: `https://get-airqr.pgnrd.fr/`
- Marketing URL: `https://get-airqr.pgnrd.fr/`
- Privacy policy URL: `https://get-airqr.pgnrd.fr/privacy`
- Copyright: `2026 Lucas Poignard` (legal holder, same as LICENSE; SenTent stays the publisher name)
- Screenshots: `docs/release/store-assets-2026-08/appstore/<fr|en>/ios-01..05` (1290x2796, iPhone 6.9") and `appstore/<fr|en>/1206x2622/` (iPhone 6.3").
- Translated texts for every storefront language: `docs/release/appstore-metadata/` (see its README).

App Review notes:

```text
Aucun compte n'est nécessaire. Pour tester la réception, générez un QR animé depuis l'onglet d'envoi d'un second appareil (ou depuis la version web https://airqr.pgnrd.fr sur un ordinateur), puis scannez-le avec le scanner de l'app. La synchronisation serveur est optionnelle et désactivée par défaut.
```

Since the 5.6 rejection of 1.1.2 (see `app-review-notes-5.6.md`), every
submission also lists the optional features a reviewer can find, so nothing
looks hidden. Add to the notes:

```text
Optional features, all visible in the app and off by default:
- Settings > Server sync: syncs history with a server the user hosts themselves. It asks for that server's own username and password; it is not an AirQR account and no AirQR server exists. It cannot be tested without such a server, and the core features never need it.
- Settings > Offline web app: serves the same AirQR encoder/decoder web page to a browser on another device on the same local network.
- Encoder tab: a dismissible card linking to the project's open-source GitHub page.
The app has no remote configuration and nothing changes after review.
```

## App privacy

"Data Not Collected": encoding, decoding and history stay on device; the
optional sync is off by default and only talks to a server URL the user
configures (SenTent runs no AirQR cloud). Matches https://get-airqr.pgnrd.fr/privacy.

## Pricing

Free, all territories.

## Status in App Store Connect (2026-11-30)

Filled and saved: version 1.1.0 texts, URLs, copyright, review notes (sign-in
not required), build 4 attached, 5 iPhone screenshots (re-exported to
1206x2622 in `store-assets-2026-08/appstore/1206x2622/`, the size App Store
Connect now asks for), subtitle, categories, content rights, age rating 4+,
free price, availability in 174 territories (mainland China removed: it
requires a security assessment and an AIGC filing for new apps), privacy
policy URL and "Data Not Collected".

Left to the account owner: App Review contact (name, phone, email), Publish
on the App Privacy page, EU trader status (Digital Services Act), then
"Ajouter pour vérification" / submit.

## Status after release (2026-12-02)

Version 1.1.0 went live on 2026-12-01 but is missing from every EU storefront
(FR, DE, BE, IT, ES, NL, AT, PL, IE, LI return no result from the iTunes lookup
API, while US, GB, CH, NO, IS, CA, JP do). Cause: the EU trader status (Digital
Services Act) was never declared. Fix in App Store Connect > Business (or App
Information > Digital Services Act), no new build needed.

Version 1.1.1 brings: `CFBundleLocalizations` (en, fr) so iOS shows the French
UI and the store lists both languages (1.1.0 shows English only), English as
primary listing language, translated listings and English screenshots.
