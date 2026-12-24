"""Runs the helper against a stand-in for Pumas. `python3 -m unittest`."""

import http.client
import importlib.util
import json
import pathlib
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# The folder it is in gets published as it is.
sys.dont_write_bytecode = True
SOURCE = pathlib.Path(__file__).parent.parent / "public" / "pumas-bridge.py"
spec = importlib.util.spec_from_file_location("pumas_bridge", SOURCE)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

SITE = "https://mrscripty.github.io"


class FakePumas(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def answer(self, status, body, kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/.well-known/pumas":
            endpoint = f"http://127.0.0.1:{self.server.server_port}"
            found = {
                "endpoint": endpoint,
                "service_generation": "service-1",
                "instance": {"generation": "instance-1"},
            }
            self.answer(200, json.dumps(found).encode())
            return
        self.server.seen.append(dict(self.headers))
        self.answer(200, b'{"data":[]}')

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.seen.append(dict(self.headers))
        if self.path == "/v1/model-operations":
            self.answer(400, b'{"error":{"code":"x","message":"no"}}')
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(b"data: " + body + b"\n\n")
        self.wfile.flush()
        self.server.gate.wait(5)
        try:
            for _ in range(20):
                self.wfile.write(b"data: [DONE]\n\n")
                time.sleep(0.01)
        except OSError:
            self.server.hung_up.set()


def serve(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.pumas = serve(ThreadingHTTPServer(("127.0.0.1", 0), FakePumas))
        self.pumas.seen = []
        self.pumas.gate = threading.Event()
        self.pumas.hung_up = threading.Event()
        locator = bridge.Locator(("127.0.0.1", self.pumas.server_port))
        self.bridge = serve(bridge.Bridge(0, [SITE], locator))
        self.addCleanup(self.close)
        silence = unittest.mock.patch.object(bridge.Handler, "log_message")
        silence.start()
        self.addCleanup(silence.stop)

    def close(self):
        self.pumas.gate.set()
        for server in (self.bridge, self.pumas):
            server.shutdown()
            server.server_close()

    def ask(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.bridge.server_port, timeout=5)
        self.addCleanup(connection.close)
        connection.request(method, path, body, {"Origin": SITE, **(headers or {})})
        return connection.getresponse()

    def test_passes_the_site_on_without_its_origin(self):
        response = self.ask("GET", "/v1/models")
        self.assertEqual((response.status, response.read()), (200, b'{"data":[]}'))
        self.assertEqual(response.getheader("Access-Control-Allow-Origin"), SITE)
        [seen] = self.pumas.seen
        self.assertNotIn("Origin", seen)
        self.assertEqual(seen["Pumas-Instance-Generation"], "instance-1")
        self.assertEqual(seen["Pumas-Service-Generation"], "service-1")

    def test_refuses_everyone_else(self):
        port = self.bridge.server_port
        for headers in (
            {"Origin": "https://example.org"},
            {"Origin": "null"},
            {"Origin": SITE + ".example.org"},
            {"Host": f"example.org:{port}"},
            {"Host": f"127.0.0.1.example.org:{port}"},
        ):
            with self.subTest(headers):
                response = self.ask("GET", "/v1/models", headers=headers)
                self.assertEqual(response.status, 403)
                if "Origin" in headers:
                    self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
        self.assertEqual(self.pumas.seen, [])

    def test_offers_only_a_few_routes(self):
        for method, path in (
            ("GET", "/rpc"),
            ("GET", "/v1/models?x=1"),
            ("GET", "/v1/../rpc"),
            ("POST", "/v1/models"),
            ("GET", "/v1/chat/completions"),
        ):
            with self.subTest(path):
                body = "{}" if method == "POST" else None
                headers = {"Content-Type": "application/json"} if body else None
                self.assertEqual(self.ask(method, path, body, headers).status, 404)
        self.assertEqual(self.pumas.seen, [])

    def test_limits_what_can_be_sent(self):
        url = "/v1/chat/completions"
        self.assertEqual(self.ask("POST", url, "{}", {"Content-Type": "text/plain"}).status, 400)
        too_large = {"Content-Type": "application/json", "Content-Length": str(2**30)}
        self.assertEqual(self.ask("POST", url, None, too_large).status, 413)

    def test_answers_the_browsers_questions(self):
        asked = {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Private-Network": "true",
        }
        response = self.ask("OPTIONS", "/v1/chat/completions", headers=asked)
        self.assertEqual(response.status, 204)
        self.assertEqual(response.getheader("Access-Control-Allow-Private-Network"), "true")
        self.assertEqual(response.getheader("Access-Control-Allow-Headers"), "Content-Type")

    def test_passes_failures_on(self):
        json_body = {"Content-Type": "application/json"}
        response = self.ask("POST", "/v1/model-operations", "{}", json_body)
        self.assertEqual(response.status, 400)
        self.assertEqual(json.loads(response.read())["error"]["message"], "no")

    def test_streams_text_before_it_is_finished(self):
        json_body = {"Content-Type": "application/json"}
        response = self.ask("POST", "/v1/chat/completions", '{"a":1}', json_body)
        self.assertEqual(response.readline(), b'data: {"a":1}\n')
        self.assertFalse(self.pumas.gate.is_set())
        self.pumas.gate.set()
        self.assertIn(b"[DONE]", response.read())

    def test_hangs_up_on_pumas_when_the_page_does(self):
        json_body = {"Content-Type": "application/json"}
        response = self.ask("POST", "/v1/chat/completions", "{}", json_body)
        response.readline()
        response.close()
        time.sleep(0.8)
        self.pumas.gate.set()
        self.assertTrue(self.pumas.hung_up.wait(3))

    def test_says_when_pumas_is_not_running(self):
        self.bridge.locator = bridge.Locator(("127.0.0.1", 1))
        response = self.ask("GET", "/v1/models")
        self.assertEqual(response.status, 503)
        self.assertIn("not running", response.read().decode())


class RegistryTest(unittest.TestCase):
    def test_finds_the_newest_library_and_skips_damaged_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "registry.db"
            self.assertEqual(bridge.advertised_endpoints(path), [])
            database = sqlite3.connect(path)
            database.execute("CREATE TABLE http_services (owner_started_at, description_json)")
            rows = [
                (1, '{"endpoint":"http://127.0.0.1:1111"}'),
                (3, '{"endpoint":"http://127.0.0.1:3333"}'),
                (4, "not json"),
                (5, '{"endpoint":"http://example.org:80"}'),
                (6, '{"endpoint":7}'),
            ]
            database.executemany("INSERT INTO http_services VALUES (?, ?)", rows)
            database.commit()
            database.close()
            found = bridge.advertised_endpoints(path)
            self.assertEqual(found, [("127.0.0.1", 3333), ("127.0.0.1", 1111)])

    def test_only_accepts_whole_origins(self):
        self.assertEqual(bridge.origin("http://localhost:4173"), "http://localhost:4173")
        for value in ("*", "null", "https://example.org/", "example.org", "https://a@b.org"):
            with self.subTest(value), self.assertRaises(bridge.argparse.ArgumentTypeError):
                bridge.origin(value)


if __name__ == "__main__":
    unittest.main()
