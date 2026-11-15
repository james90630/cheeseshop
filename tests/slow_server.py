"""Test helper: serves a folder, plus /slow?ms=N which answers after N ms. A page that loads
/slow keeps its load event back that long, so a headless browser's --dump-dom (taken at load)
captures the page after N ms of real time - long enough for a worker to finish its work.

    python slow_server.py <folder> [port]
"""
import functools
import http.server
import sys
import time
import urllib.parse


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/slow":
            time.sleep(int(urllib.parse.parse_qs(u.query).get("ms", ["1000"])[0]) / 1000)
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.end_headers()
            self.wfile.write(b"GIF89a\x01\x00\x01\x00\x00\x00\x00;")
            return
        super().do_GET()

    def log_message(self, *a):
        pass


folder = sys.argv[1]
port = int(sys.argv[2]) if len(sys.argv) > 2 else 8766
http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=folder)).serve_forever()
