"""Package the committed extension and collect the changes in one push."""

import io
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SLUG = "tabbit"
FILES = ("manifest.json", "LICENSE", "README.md", "assets", "icons", "lib", "options",
         "background", "config", "modal", "popup")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def build(run, before, output):
    # Read only committed files. Keep the source manifest unchanged on main.
    source = git("archive", "--format=zip", "HEAD", *FILES)
    output.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(source)) as tree:
        manifest = json.loads(tree.read("manifest.json"))
        major, minor, _ = manifest["version"].split(".")
        if not 1 <= run <= 65535:
            raise ValueError("Patch number is outside Chromium's version range")
        version = f"{major}.{minor}.{run}"
        manifest["version"] = version
        with zipfile.ZipFile(output / f"{SLUG}.zip", "w", zipfile.ZIP_DEFLATED) as package:
            for path in tree.namelist():
                if path.endswith("/"):
                    continue
                data = tree.read(path)
                if path == "manifest.json":
                    data = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode()
                package.writestr(f"{SLUG}/{path}", data)

    # A force push may remove the old tip from the checkout.
    if subprocess.run(["git", "cat-file", "-e", before + "^{commit}"], cwd=ROOT,
                      stderr=subprocess.DEVNULL).returncode == 0:
        commits = git("log", "--reverse", "--format=- %s (%h)", f"{before}..HEAD").decode()
    else:
        commits = ""
    if not commits and "GITHUB_EVENT_PATH" in os.environ:
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
        commits = "\n".join(f"- {c['message'].splitlines()[0]} ({c['id'][:7]})"
                            for c in event.get("commits", []))
    if not commits:
        commits = git("log", "-1", "--format=- %s (%h)").decode()
    repo = os.environ.get("GITHUB_REPOSITORY", f"josh-uudal/{SLUG}")
    head = git("rev-parse", "HEAD").decode().strip()
    compare = f"https://github.com/{repo}/compare/{before}...{head}"
    notes = f"""### Changes

{commits.strip()[:50000]}

[Compare the full push]({compare}) · [Changelog](https://github.com/{repo}/blob/{head}/docs/CHANGELOG.md)

### Install

1. Download `{SLUG}.zip` and unzip it into a folder you will keep.
2. Open your browser's extensions page and enable **Developer mode**.
3. Choose **Load unpacked** and select the `{SLUG}` folder containing `manifest.json`.
"""
    (output / "notes.md").write_text(notes, encoding="utf-8")
    return version


if __name__ == "__main__":
    print(build(int(sys.argv[1]), sys.argv[2], Path(sys.argv[3])))
