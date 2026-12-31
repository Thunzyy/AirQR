import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Web sync requires Node.js")
@pytest.mark.parametrize("generated_version", [None, "1.2.2", "1.2.3"])
def test_html_download_uses_current_version(tmp_path, generated_version):
    script = Path("apps/web/scripts/sync-linksite-assets.mjs")
    (tmp_path / script.parent).mkdir(parents=True)
    shutil.copyfile(Path(__file__).resolve().parents[3] / script, tmp_path / script)
    (tmp_path / "VERSION").write_text("1.2.3\n")
    name = "airqr-portable.html"
    bundled = tmp_path / "apps/flutter/assets/web" / name
    bundled.parent.mkdir(parents=True)
    bundled.write_text('<meta name="application-version" content="1.2.3" />bundled')
    expected = bundled.read_bytes()
    if generated_version:
        generated = tmp_path / "dist/web-singlefile" / name
        generated.parent.mkdir(parents=True)
        generated.write_text(f'<meta name="application-version" content="{generated_version}" />new build')
        if generated_version == "1.2.3":
            expected = generated.read_bytes()

    subprocess.run(["node", str(script)], cwd=tmp_path, check=True)

    for folder in ["apps/web/public", "apps/web/dist", "apps/flutter/assets/web"]:
        assert (tmp_path / folder / name).read_bytes() == expected
