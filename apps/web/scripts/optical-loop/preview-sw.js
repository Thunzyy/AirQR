// Take over from an installed AirQR PWA without interrupting an active scan.
// The optical preview must load each new decoder directly from the server.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
