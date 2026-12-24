#!/usr/bin/env python3
"""Serve the prototype on every interface, never cached.

    python3 prototype/serve.py [port]      (default 2470)
"""
import functools
import http.server
import pathlib
import sys


class NoStore(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 2470
here = pathlib.Path(__file__).resolve().parent
handler = functools.partial(NoStore, directory=str(here))
http.server.ThreadingHTTPServer(("0.0.0.0", port), handler).serve_forever()
