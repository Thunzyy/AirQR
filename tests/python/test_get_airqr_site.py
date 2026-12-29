from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "apps" / "get-airqr"


def test_download_platform_order_and_release_links() -> None:
    html = (SITE / "index.html").read_text(encoding="utf-8")

    expected_order = [
        'data-platform="android"',
        'data-platform="ios"',
        'data-platform="windows"',
        'data-platform="linux"',
        'data-platform="macos"',
        'data-platform="offline"',
    ]
    positions = [html.index(marker) for marker in expected_order]
    assert positions == sorted(positions)

    expected_assets = [
        "AirQR.ipa",
        "AirQR.apk",
        "AirQR-macos-universal.zip",
        "AirQR-windows-x64-setup.exe",
        "AirQR-windows-x64.zip",
        "AirQR-linux-x64.deb",
        "AirQR-portable.html",
    ]
    version = (ROOT / "VERSION").read_text().strip()
    for asset in expected_assets:
        assert (
            f"https://github.com/Thunzyy/AirQR/releases/download/v{version}/{asset}"
            in html
        )

    assert "https://play.google.com/store/apps/details?id=com.airqr.mobile" in html
    assert "https://apps.apple.com/app/airqr/id6840980709?platform=mac" in html
    assert "./assets/mac-app-store-badge.svg" in html
    js = (SITE / "main.js").read_text(encoding="utf-8")
    assert "https://apps.apple.com/app/airqr/id6840980709?platform=mac" in js
    assert "Use the web app" not in html
    assert "Signing is required" in html
    assert "not notarized" in html
    assert html.index("<h3>Android</h3>") < html.index("<h3>iPhone</h3>")
    assert html.index("<h3>Debian / Ubuntu</h3>") < html.index("<h3>macOS</h3>")


def test_landing_copy_has_no_em_dash_or_template_labels() -> None:
    for name in ("index.html", "privacy.html"):
        assert "—" not in (SITE / name).read_text(encoding="utf-8"), name
    html = (SITE / "index.html").read_text(encoding="utf-8")
    assert "section-index" not in html
    assert "proof-list" not in html
    assert "<span>01</span>" not in html
    assert "data-detect-note" in html


def test_hero_plays_the_local_film_on_request() -> None:
    html = (SITE / "index.html").read_text(encoding="utf-8")
    assert html.count("<video") == 1
    player = html.split("<video", 1)[1].split(">", 1)[0].split()
    assert {"controls", "playsinline", 'preload="metadata"'} <= set(player)
    assert "autoplay" not in player
    assert "data-qr-player" not in html
    for attr, suffix in (("src", ".mp4"), ("poster", ".png")):
        path = next(prop.split('"')[1] for prop in player if prop.startswith(attr + "="))
        assert path.startswith("./assets/") and path.endswith(suffix)
        assert (SITE / path).stat().st_size > 0
        if attr == "poster":
            assert (SITE / path).read_bytes().startswith(b"\x89PNG\r\n\x1a\n")


def test_static_site_has_no_inline_code_and_all_local_assets_exist() -> None:
    html = (SITE / "index.html").read_text(encoding="utf-8")

    assert "<style" not in html
    assert "<script>" not in html
    assert 'src="./main.js?v=' in html
    assert 'href="./styles.css?v=' in html

    local_assets = [
        "logo.svg",
        "feature-graphic.png",
        "google-play-badge.png",
        "app-store-badge.svg",
        "app-store-coming-soon.svg",
        "how-choose-file.png",
        "how-qr-animation.png",
        "how-scan-rebuild.png",
        "favicon-32x32.png",
        "apple-touch-icon.png",
        "android-chrome-192x192.png",
        "android-chrome-512x512.png",
    ]
    for asset in local_assets:
        assert (SITE / "assets" / asset).is_file(), asset


def test_privacy_policy_page_is_static_ascii_html() -> None:
    html = (SITE / "privacy.html").read_text(encoding="utf-8")
    index = (SITE / "index.html").read_text(encoding="utf-8")
    sitemap = (SITE / "sitemap.xml").read_text(encoding="utf-8")
    headers = (SITE / "_headers").read_text(encoding="utf-8")
    redirects = (SITE / "_redirects").read_text(encoding="utf-8")

    assert "<style" not in html
    assert "<script>" not in html
    assert "<script " not in html
    assert 'href="./styles.css"' in html
    assert "Privacy Policy" in html
    assert "Politique de confidentialité" in html
    assert "SenTent" in html
    assert "Poignard.lucas@gmail.com" in html
    assert "+33620606243" in html
    assert "Saint-Maur-des-Fossés" in html
    assert "Move files through light." not in html
    assert 'href="./privacy"' in index
    assert "https://get-airqr.pgnrd.fr/privacy" in sitemap
    assert "/privacy" in headers
    assert "/privacy /privacy.html 200" not in redirects


def test_cloudflare_headers_are_fail_closed() -> None:
    headers = (SITE / "_headers").read_text(encoding="utf-8")

    assert "Content-Security-Policy:" in headers
    assert "frame-ancestors 'none'" in headers
    assert "object-src 'none'" in headers
    assert "X-Content-Type-Options: nosniff" in headers
    assert "Permissions-Policy:" in headers
    assert "Cache-Control: no-cache" in headers
