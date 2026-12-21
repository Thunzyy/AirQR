# get-airqr.pgnrd.fr design direction

The download page for AirQR. One job: get a visitor to the right build for their device, and show in a few seconds what AirQR does.

Reading this as: a product download page for technical users who move files between devices that should not share a network. The visual language is dark and editorial. Dials: ENERGY 2, RHYTHM 2, MOTION 2.

## Identity

- **Theme: dark only.** Every product screenshot on the page is the dark AirQR UI, and a light page would frame them as foreign objects. A QR code is also read best as a white square on a dark field, so the dark page leaves the QR as the brightest thing on screen.
- **Palette:** near-black ground `#111213`, one warm off-white for text `#f5f5f4`, white for the primary action. Grey comes only from alpha steps of the text color.
- **Accent: logo cyan `#48c2e1`.** It is the only color in the AirQR logo, so the one accent on the page ties back to the mark in the header. On this page it marks one thing only: the build that fits the visitor's device (a "Your device" tag, the card ring and a soft cyan wash at the top of that card, which is also moved to the first slot). It never decorates.
- **Demo.** The 16:9 player shows a computer and phone on a dark background with the original AirQR accent color. Keep the entire picture visible at every viewport size.
- **Type:** the system UI stack, heavy (800) and tightly tracked for display, regular for body. The reason is speed and a native feel on every platform AirQR ships to, with no web font request and no CSP exception.
- **Radius:** 14 px controls, 22 to 28 px cards, pills only for the nav action and the recommendation tag.

## Layout rules

- No eyebrow labels, no numbered counters, no pill chips repeating the copy.
- Sections do not share one template: a split heading for the "why", a stacked heading over one download panel (the visitor's build as a featured row, every other build as an aligned compact row), a title above the three screenshots, and a two-column closing card.
- Hover feedback only on things you can click.

## Motion

- Hero copy enters once on load (staggered fade and rise, 520 ms).
- The 38-second demo starts on request. The browser provides playback, sound and fullscreen controls, including when JavaScript is disabled.
- Press feedback (`scale: 0.96` to `0.97`, 160 ms) on every button, badge and link that triggers an action.
