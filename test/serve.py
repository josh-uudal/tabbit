"""Serve the repo for test/harness.html, with caching turned off.

`python -m http.server` sends Last-Modified and no Cache-Control, so Chrome
caches the ES modules heuristically. The harness then imports yesterday's
popup.js or modal.js against today's flows and fails in ways that point at the
wrong file. Every response here says no-store, so an edit is always what runs.

Usage, from the repo root:  python test/serve.py [port]   (default $PORT, then 8777)
"""

import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class NoStoreHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8777))
    handler = partial(NoStoreHandler, directory=str(ROOT))
    print(f"Serving {ROOT} at http://localhost:{port}/ (no-store)")
    ThreadingHTTPServer(("", port), handler).serve_forever()
