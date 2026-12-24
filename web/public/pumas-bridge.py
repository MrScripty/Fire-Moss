#!/usr/bin/env python3
"""Lets the Fire Moss website use the Pumas Library running on this computer.

    python3 pumas-bridge.py

Pumas refuses requests from websites, and listens on a different port each time
it starts. This helper finds it, and passes on requests from the Fire Moss
website only, to the few Pumas routes that list models and generate content.
It listens on this computer alone, needs Python 3.9 or later, and installs
nothing. Stop it with Ctrl+C.
"""

import argparse
import http.client
import json
import os
import pathlib
import re
import select
import socket
import sqlite3
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

DEFAULT_PORT = 8317
DEFAULT_ORIGINS = ["https://mrscripty.github.io"]
ROUTES = {
    "/v1/models": "GET",
    "/v1/chat/completions": "POST",
    "/v1/model-operations": "POST",
    "/v1/audio/speech": "POST",
}
MAX_REQUEST_BYTES = 4 * 1024 * 1024
MAX_DESCRIPTION_BYTES = 64 * 1024
MAX_AT_ONCE = 8
CONNECT_SECONDS = 5
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")


class NotFound(Exception):
    """Pumas is not running, or cannot be reached. The message says what to do."""


def registry_path():
    """Where Pumas records the libraries that are open."""
    override = os.environ.get("PUMAS_REGISTRY_DB_PATH")
    if override:
        return pathlib.Path(override)
    home = pathlib.Path.home()
    if sys.platform == "win32":
        config = pathlib.Path(os.environ.get("APPDATA", home / "AppData/Roaming"))
    elif sys.platform == "darwin":
        config = home / "Library/Application Support"
    else:
        config = pathlib.Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    return config / "pumas" / "registry.db"


def advertised_endpoints(path):
    """Addresses from the registry, newest first. Many belong to closed libraries."""
    if not path.is_file():
        return []
    connection = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)
    try:
        rows = connection.execute(
            "SELECT description_json FROM http_services ORDER BY owner_started_at DESC LIMIT 20"
        ).fetchall()
    except sqlite3.DatabaseError:
        return []
    finally:
        connection.close()
    endpoints = []
    for (text,) in rows:
        try:
            endpoints.append(loopback(json.loads(text)["endpoint"]))
        except (ValueError, KeyError, TypeError):
            continue
    return endpoints


def loopback(url):
    """The host and port of an http address on this computer."""
    if not isinstance(url, str):
        raise ValueError("an address must be text")
    parts = urlsplit(url)
    if parts.scheme != "http" or parts.hostname not in LOOPBACK_HOSTS or not parts.port:
        raise ValueError(f"{url} is not an http address on this computer")
    return parts.hostname, parts.port


def describe(endpoint):
    """Asks a server whether it is Pumas. Returns headers that address only that run of it."""
    connection = http.client.HTTPConnection(*endpoint, timeout=CONNECT_SECONDS)
    try:
        connection.request("GET", "/.well-known/pumas")
        response = connection.getresponse()
        if response.status != 200:
            return None
        found = json.loads(response.read(MAX_DESCRIPTION_BYTES))
        if loopback(found["endpoint"])[1] != endpoint[1]:
            return None
        generations = (found["instance"]["generation"], found["service_generation"])
        if not all(re.fullmatch(r"[!-+\--~]{1,256}", value) for value in generations):
            return None
        return dict(zip(("Pumas-Instance-Generation", "Pumas-Service-Generation"), generations))
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
        return None
    finally:
        connection.close()


class Locator:
    """Remembers where Pumas is, and looks again after it restarts."""

    def __init__(self, fixed=None):
        self._fixed = fixed
        self._last = None
        self._lock = threading.Lock()

    def find(self):
        with self._lock:
            last = [self._last] if self._last else []
        known = [self._fixed] if self._fixed else last + advertised_endpoints(registry_path())
        for endpoint in known:
            fence = describe(endpoint)
            if fence is not None:
                with self._lock:
                    self._last = endpoint
                return endpoint, fence
        raise NotFound("Pumas Library is not running. Start it, then try again.")


def is_loopback_host(value):
    """Stops a website whose name was pointed at this computer."""
    match = re.fullmatch(r"(\[::1\]|[^:\[\]]+)(?::\d{1,5})?", value or "")
    return bool(match) and match.group(1).strip("[]").lower() in LOOPBACK_HOSTS


class Handler(BaseHTTPRequestHandler):
    server_version = "FireMossPumasBridge/1"
    sys_version = ""
    # Each answer ends with the connection, so streams need no length.
    protocol_version = "HTTP/1.0"
    timeout = 30

    def do_OPTIONS(self):
        if self._allowed():
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            if self.headers.get("Access-Control-Request-Private-Network") == "true":
                self.send_header("Access-Control-Allow-Private-Network", "true")
            self.end_headers()

    def do_GET(self):
        self._pass_on("GET")

    def do_POST(self):
        self._pass_on("POST")

    def _allowed(self):
        origins = self.headers.get_all("Origin") or []
        hosts = self.headers.get_all("Host") or []
        if len(hosts) == 1 and is_loopback_host(hosts[0]):
            if len(origins) == 1 and origins[0] in self.server.origins:
                return True
        self._refuse(403, "origin_not_allowed", "Only the Fire Moss website may use this helper.")
        return False

    def _cors(self):
        origin = self.headers.get("Origin")
        if origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _refuse(self, status, code, message):
        body = json.dumps({"error": {"code": code, "message": message}}).encode()
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            self.close_connection = True

    def _body(self):
        """Reads the request, or answers it with a refusal and returns None."""
        length = self.headers.get("Content-Length", "")
        if self.headers.get_content_type() != "application/json" or not length.isdecimal():
            self._refuse(400, "invalid_request", "Send JSON with its length.")
            return None
        if int(length) > MAX_REQUEST_BYTES:
            self._refuse(413, "request_too_large", "The request is too large.")
            return None
        return self.rfile.read(int(length))

    def _pass_on(self, method):
        if not self._allowed():
            return
        if ROUTES.get(self.path) != method:
            self._refuse(404, "not_offered", "This helper does not offer that.")
            return
        body = self._body() if method == "POST" else None
        if method == "POST" and body is None:
            return
        if not self.server.slots.acquire(blocking=False):
            self._refuse(503, "busy", "Too many requests at once. Try again shortly.")
            return
        try:
            self._forward(method, body)
        finally:
            self.server.slots.release()

    def _forward(self, method, body):
        try:
            endpoint, headers = self.server.locator.find()
        except NotFound as error:
            self._refuse(503, "pumas_not_running", str(error))
            return
        if body is not None:
            headers["Content-Type"] = "application/json"
        connection = http.client.HTTPConnection(*endpoint, timeout=CONNECT_SECONDS)
        try:
            connection.connect()
        except OSError:
            self._refuse(502, "pumas_unreachable", "Pumas Library stopped answering.")
            return
        # Generating can take minutes without a sign of life.
        connection.sock.settimeout(None)
        finished = threading.Event()
        watcher = threading.Thread(target=self._watch, args=(connection.sock, finished))
        watcher.start()
        try:
            self._relay(connection, method, body, headers)
        finally:
            finished.set()
            watcher.join()
            connection.close()

    def _watch(self, upstream, finished):
        """Hangs up on Pumas when the browser hangs up, which cancels the work."""
        while not finished.wait(0.3):
            try:
                readable, _, _ = select.select([self.connection], [], [], 0)
                if readable and not self.connection.recv(1, socket.MSG_PEEK):
                    upstream.shutdown(socket.SHUT_RDWR)
                    return
            except OSError:
                return

    def _relay(self, connection, method, body, headers):
        try:
            connection.request(method, self.path, body=body, headers=headers)
            response = connection.getresponse()
        except (OSError, http.client.HTTPException):
            self._refuse(502, "pumas_unreachable", "Pumas Library stopped answering.")
            return
        try:
            self.send_response(response.status)
            self._cors()
            kind = response.getheader("Content-Type", "application/octet-stream")
            self.send_header("Content-Type", kind)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            while chunk := response.read1(64 * 1024):
                self.wfile.write(chunk)
                self.wfile.flush()
        except (OSError, http.client.HTTPException):
            # Someone pressed Stop, or Pumas quit. Closing tells the other side.
            self.close_connection = True

    def log_message(self, format, *args):
        # Requests carry prompts only in their bodies, which are never logged.
        print(f"{self.log_date_time_string()}  {format % args}", flush=True)


class Bridge(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, origins, locator):
        super().__init__(("127.0.0.1", port), Handler)
        self.origins = frozenset(origins)
        self.locator = locator
        self.slots = threading.BoundedSemaphore(MAX_AT_ONCE)


def origin(value):
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise argparse.ArgumentTypeError("use a form like https://example.org")
    if value != f"{parts.scheme}://{parts.netloc}" or parts.username is not None:
        raise argparse.ArgumentTypeError("leave out everything after the site's name")
    return value


def address(value):
    try:
        return loopback(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="port to listen on")
    parser.add_argument(
        "--allow-origin",
        type=origin,
        action="append",
        metavar="SITE",
        help="another site that may use Pumas, for your own copy of Fire Moss",
    )
    parser.add_argument(
        "--pumas", type=address, metavar="URL", help="where Pumas is, instead of looking for it"
    )
    options = parser.parse_args()
    origins = DEFAULT_ORIGINS + (options.allow_origin or [])
    locator = Locator(options.pumas)
    try:
        bridge = Bridge(options.port, origins, locator)
    except OSError as error:
        sys.exit(f"Could not listen on port {options.port}: {error.strerror}")
    print(f"Ready at http://127.0.0.1:{bridge.server_port} for {', '.join(origins)}")
    try:
        (host, port), _ = locator.find()
        print(f"Found Pumas Library at http://{host}:{port}")
    except NotFound as error:
        print(error)
    print("Leave this window open. Ctrl+C stops it.", flush=True)
    try:
        bridge.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        bridge.server_close()


if __name__ == "__main__":
    main()
