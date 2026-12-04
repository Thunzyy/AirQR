const recommendations = {
  android: {
    label: "Get it on Google Play",
    href: "https://play.google.com/store/apps/details?id=com.airqr.mobile",
    device: "Android",
  },
  ios: {
    label: "Download on the App Store",
    href: "https://apps.apple.com/app/airqr/id6840980709",
    device: "an iPhone or iPad",
  },
  windows: {
    label: "Get it from Microsoft Store",
    href: "https://apps.microsoft.com/detail/9P90L5TKGMD5",
    device: "Windows",
  },
  linux: {
    label: "Download for Debian / Ubuntu",
    href: "https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-linux-x64.deb",
    device: "Linux",
  },
  macos: {
    label: "Download AirQR for Mac",
    href: "https://github.com/Thunzyy/AirQR/releases/download/v1.1.2/AirQR-macos-universal.zip",
    device: "macOS",
  },
};

function detectPlatform() {
  const userAgent = navigator.userAgent.toLowerCase();
  const platform = (navigator.userAgentData?.platform || navigator.platform || "").toLowerCase();
  const touchMac = platform.includes("mac") && navigator.maxTouchPoints > 1;

  if (userAgent.includes("android")) return "android";
  if (touchMac || /iphone|ipad|ipod/.test(userAgent)) return "ios";
  if (platform.includes("win")) return "windows";
  if (platform.includes("mac")) return "macos";
  if (platform.includes("linux")) return "linux";
  return null;
}

function applyRecommendation() {
  const platform = detectPlatform();
  const recommendation = platform ? recommendations[platform] : null;
  if (!recommendation) return;

  const heroLink = document.querySelector("[data-recommended-link]");
  if (heroLink) {
    heroLink.textContent = recommendation.label;
    heroLink.href = recommendation.href;
    heroLink.target = "_blank";
    heroLink.rel = "noopener noreferrer";
  }

  const row = document.querySelector(`[data-platform="${platform}"]`);
  if (!row) return;
  row.classList.add("is-recommended");
  // The visitor's own build comes first, in the DOM too, so tab order
  // and reading order match what is on screen.
  row.parentElement?.prepend(row);

  const titleLine = row.querySelector(".platform-title-line");
  if (titleLine) {
    const tag = document.createElement("span");
    tag.className = "recommended-tag";
    tag.textContent = "Your device";
    titleLine.append(tag);
  }

  const note = document.querySelector("[data-detect-note]");
  if (note) {
    note.textContent = `This looks like ${recommendation.device}, so its build comes first. Every other build is listed too.`;
  }
}

function bindHeaderState() {
  const header = document.querySelector(".site-header");
  if (!header) return;

  const sync = () => {
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };

  sync();
  window.addEventListener("scroll", sync, { passive: true });
}

// Hero QR: 10 real frames from the AirQR encoder, stacked in one 1-bit
// sprite, drawn at the app's default 10 fps. It plays 4 loops (4 s) on load,
// then stops; the button replays or pauses it. With reduced motion it waits
// for the button.
function bindQrPlayer() {
  const root = document.querySelector("[data-qr-player]");
  const canvas = root?.querySelector("canvas");
  const still = root?.querySelector(".qr-still");
  const count = root?.querySelector("[data-qr-count]");
  const toggle = root?.querySelector("[data-qr-toggle]");
  const context = canvas?.getContext("2d");
  if (!root || !canvas || !still || !count || !toggle || !context) return;

  const FRAMES = 10;
  const FRAME_MS = 100;
  const AUTOPLAY_LOOPS = 4;
  const size = canvas.width;
  const sprite = new Image();
  let frame = 0;
  let timer = null;
  let remaining = 0;

  const draw = () => {
    context.drawImage(sprite, 0, frame * size, size, size, 0, 0, size, size);
    count.textContent = `frame ${frame + 1} of ${FRAMES}`;
  };

  const stop = () => {
    window.clearInterval(timer);
    timer = null;
    toggle.textContent = "Play";
  };

  const play = (loops) => {
    if (timer) return;
    remaining = loops * FRAMES;
    toggle.textContent = "Pause";
    timer = window.setInterval(() => {
      frame = (frame + 1) % FRAMES;
      draw();
      remaining -= 1;
      if (remaining <= 0) stop();
    }, FRAME_MS);
  };

  sprite.addEventListener("load", () => {
    context.imageSmoothingEnabled = false;
    draw();
    canvas.hidden = false;
    still.hidden = true;
    toggle.hidden = false;
    toggle.addEventListener("click", () => (timer ? stop() : play(AUTOPLAY_LOOPS)));
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce) play(AUTOPLAY_LOOPS);
  });
  sprite.src = "./assets/hero-qr-frames.png";
}

document.documentElement.classList.add("js");
applyRecommendation();
bindHeaderState();
bindQrPlayer();
