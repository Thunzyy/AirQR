from __future__ import annotations

import base64
import importlib.util
import sys
from pathlib import Path

import pytest


module_path = Path(__file__).resolve().parents[3] / "build" / "web_singlefile.py"
spec = importlib.util.spec_from_file_location("web_singlefile_tests", module_path)
singlefile = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = singlefile
spec.loader.exec_module(singlefile)


@pytest.mark.parametrize(
    "code, expected",
    [
        (
            'const X0 = "modulepreload", Z0 = function(l) {\n return "/" + l;\n }, cache = {};',
            'return globalThis.__airqr_asset_url("/" + l);',
        ),
        (
            "const a='modulepreload',g1=function(x){return '/'+x},b={};",
            'return globalThis.__airqr_asset_url("/" + x)',
        ),
    ],
)
def test_lazy_route_preloads_resolve_embedded_assets_regardless_of_minified_names(code, expected):
    patched = singlefile.patch_js_module(code, "/assets/index.js", [], {})
    assert expected in patched


def test_unrelated_path_builders_are_unchanged():
    code = 'const g1 = function(path) { return "/" + path; };'
    assert singlefile.patch_js_module(code, "/assets/index.js", [], {}) == code


def test_resolve_hashed_wasm_literal_once_in_worker():
    code = 'const file="/assets/zxing_reader-Ab_12.wasm";'
    url = 'new URL("/assets/codec.wasm", import.meta.url)'
    patched = singlefile.patch_js_module(code + url, "/assets/scan.worker.js", [], {})
    assert patched == (
        'const file=globalThis.__airqr_asset_url("/assets/zxing_reader-Ab_12.wasm");'
        'globalThis.__airqr_asset_url("/assets/codec.wasm")'
    )


def test_portable_embeds_each_wasm_payload_once(tmp_path, monkeypatch):
    monkeypatch.setattr(singlefile, "__file__", str(tmp_path / "build/web_singlefile.py"))
    monkeypatch.setattr(sys, "argv", ["web_singlefile.py"])
    (tmp_path / "VERSION").write_text("1.0.0")
    dist = tmp_path / "apps/web/dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text(
        '<link rel="stylesheet" href="/assets/main.css">'
        '<script type="module" src="/assets/main.js"></script>'
    )
    (assets / "main.css").write_text("body {}")
    (assets / "main.js").write_text('new Worker("/assets/scan.worker.js")')
    (assets / "scan.worker.js").write_text('fetch("/assets/reader.wasm")')
    payload = b"\x00asm\x01\x00\x00\x00"
    (assets / "reader.wasm").write_bytes(payload)

    assert singlefile.main() == 0
    output = tmp_path / "dist/web-singlefile/airqr-portable.html"
    html = output.read_bytes()
    assert html.count(base64.b64encode(payload)) == 1
    assert b'"/assets/scan.worker.js":["/assets/reader.wasm"]' in html
