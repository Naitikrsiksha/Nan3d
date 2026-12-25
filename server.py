"""Nan3d chalane ke liye chhota server. Is file ko Pydroid 3 (ya kisi bhi Python) mein Run karo,
phir phone ke Chrome mein http://localhost:8000 kholo."""
import functools
import http.server
import os

PORT = 8000
FOLDER = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".css": "text/css",
        ".webmanifest": "application/manifest+json",
    }


if __name__ == "__main__":
    if not os.path.isfile(os.path.join(FOLDER, "index.html")):
        raise SystemExit("index.html nahi mila. Poori zip extract karke usi folder ki server.py chalao.")
    handler = functools.partial(Handler, directory=FOLDER)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
        print(f"Nan3d chal raha hai: Chrome mein http://localhost:{PORT} kholo")
        print("Band karne ke liye Stop dabao")
        server.serve_forever()
