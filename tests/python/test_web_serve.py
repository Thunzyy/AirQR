"""Exercise the offline web server over loopback, including its memory cache."""

from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread

import pytest

from apps.web.serve import AirQRRequestHandler, FileCache, SECURITY_HEADERS


@pytest.fixture
def request_file(tmp_path, monkeypatch):
    monkeypatch.setattr(AirQRRequestHandler, "cache", FileCache())
    handler = partial(AirQRRequestHandler, directory=tmp_path)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, args=(0.01,))
        thread.start()

        def request_file(path, method="GET", status=200):
            connection = HTTPConnection(*server.server_address, timeout=5)
            try:
                connection.request(method, path)
                response = connection.getresponse()
                assert response.status == status
                for header, value in SECURITY_HEADERS.items():
                    assert response.headers[header] == value
                return response.headers, response.read()
            finally:
                connection.close()

        try:
            yield request_file
        finally:
            server.shutdown()
            thread.join()


def test_versioned_assets_are_immutable(tmp_path, request_file):
    assets = tmp_path / "assets"
    assets.mkdir()
    for name in (
        "qr-encoder.worker-BnNAHZGl.js",
        "index-BQOpyQur.css",
        "airqr_core_bg-BSUkZBcM.wasm",
        "airqr_core_bg-DTyXbeML.wasm",
        "linksite-qF_pkHc_.js",
    ):
        (assets / name).write_bytes(name.encode())
        for method in ("GET", "GET", "HEAD"):
            headers, body = request_file(f"/assets/{name}", method)
            assert body == (name.encode() if method == "GET" else b"")
            assert headers.get_all("Cache-Control") == ["public, max-age=31536000, immutable"]
            assert "Pragma" not in headers and "Expires" not in headers


def test_pages_unversioned_files_and_errors_are_not_stored(tmp_path, request_file):
    for name in (
        "index.html", "sw.js", "fonts.css", "assets/worker.js",
        "assets/index-short.js", "assets/core.wasm", "assets/index-BQOpyQur.html",
        "assets/logo-BQOpyQur.png", "api/index-BQOpyQur.js",
        "assets/nested/index-BQOpyQur.js", "assets/page-BQOpyQur.js/index.html",
    ):
        file = tmp_path / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("test")
        headers, _ = request_file("/" + name)
        assert "no-store" in headers["Cache-Control"]

    for path, status in (
        ("/", 200),
        ("/assets/page-BQOpyQur.js", 200),
        ("/assets/worker.js?v=BnNAHZGl", 200),
        ("/assets/missing-BQOpyQur.js", 404),
    ):
        headers, _ = request_file(path, status=status)
        assert "no-store" in headers["Cache-Control"]
