# App Review - Guideline 5.6 answer (AirQR iOS 1.1.2)

Submission `218c9f2d-aae9-430d-a384-a81cf1bf95e7`, sent 2026-12-03. App Review
rejected it under guideline 5.6 (Developer Code of Conduct) with no further
detail: "the app contains features that appear to have been intentionally
hidden during the review process".

## What we found

Nothing hidden was added in 1.1.2. The iOS code diff from the approved 1.1.0
(`0a7513ee..a5eb311c`) only adds the camera lens picker, the French UI, the
redesigned scan result screen, the Settings edge-swipe back gesture, UIScene
and the iOS 15 minimum. The app has no remote configuration, no server-side
switches and nothing gated by date, region or review status.

The likely trigger is the gap between the review notes and what a reviewer
sees in the app. The 2.1 notes said "no login or credentials", yet three
optional features were not described:

1. Settings > Server sync: username and password for a server the user hosts.
2. Settings > Offline web app: serves the AirQR web page on the local network.
3. The dismissible Encoder card that links to GitHub releases.

## Answer pasted in the Resolution Center

```text
Hello,

Thank you for your message. We would like to clarify, because AirQR contains no hidden, dormant or remotely enabled features. The app has no remote configuration, no server-side switches, and no behavior that depends on date, region or review status. Every feature is reachable from the app's tabs as soon as the app is launched, and the same features were present and visible in version 1.1.0, which App Review approved.

Version 1.1.2 only adds: a camera lens picker in the Scanner (0.5x / 1x / 2x), the French interface, a redesigned scan result screen, and an edge-swipe back gesture in Settings.

For completeness, here are the optional features we did not describe in detail in our earlier notes:
1. Settings > Server sync: optional sync to a server that the user hosts themselves. It asks for that server's own username and password and is off by default. It is not an AirQR account, and the core features never require it.
2. Settings > Offline web app: serves the same AirQR encoder/decoder page to a browser on another device on the same local network.
3. A dismissible card in the Encoder tab that links to the project's open-source GitHub page.

Could you tell us which feature or behavior you consider hidden? We will gladly remove it from the iOS app or document it further.

Best regards,
Lucas Poignard
```

App Review replied that they would continue the review, with no further
issue at that point. No new build was needed.

## Fallback if 5.6 comes back

Ship an App Store build without those three features on iOS and macOS
(`Platform.isIOS || Platform.isMacOS`), keep them on Android, desktop and
web, and say so in the Resolution Center before resubmitting.
