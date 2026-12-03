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
    note.textContent = `This looks like ${recommendation.device}, so its build is marked in green. Every other build is listed too.`;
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

document.documentElement.classList.add("js");
applyRecommendation();
bindHeaderState();
