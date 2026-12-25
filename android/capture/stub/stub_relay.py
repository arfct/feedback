# /// script
# requires-python = ">=3.9"
# dependencies = ["jsonschema>=4.18"]
# ///
"""
A stub of the relay for testing the capture app without a deploy.

    uv run android/capture/stub/stub_relay.py --port 8821 --out "$TMPDIR/capture-stub"

From the emulator it is http://10.0.2.2:8821. It answers the device flow
(`/v1/auth/device`, `/v1/auth/device/poll`, approving on the second poll),
`/v1/whoami`, `/v1/settings`, `GET /v2/products`, `GET /v2/products/resolve`,
and `POST /v2/reports`, which it checks: the `report` part must validate
against schema/report.v2.schema.json, `routing.destination` must be one of the
product's destinations, and every listed attachment must have its part.
Each request it receives is written to --out as JSON with the parts beside it.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import jsonschema

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SCHEMA = json.load(open(os.path.join(ROOT, "schema", "report.v2.schema.json")))
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)
PRODUCTS = [
    {"product": "demo", "repo": "arfct/demo", "canPush": True, "destinations": ["github", "slack", "inbox"]},
    {"product": "menagerie", "repo": "arfct/menagerie", "canPush": False, "destinations": ["github"]},
    # As an older relay lists it, with no destinations.
    {"product": "atlas", "repo": "arfct/atlas", "canPush": False},
]
# The products set up for a package, for /v2/products/resolve.
PACKAGES = {"com.google.android.deskclock": ["menagerie"], "com.android.settings": ["demo", "atlas"]}
TOKEN = "stub-token"
polls = {}
receipts = {}
number = [140]


def parse_multipart(body, content_type):
    m = re.search(r'boundary="?([^";]+)"?', content_type or "")
    if not m:
        return None
    boundary = ("--" + m.group(1)).encode()
    parts = []
    for chunk in body.split(boundary)[1:]:
        if chunk.startswith(b"--"):
            break
        chunk = chunk[2:] if chunk.startswith(b"\r\n") else chunk
        head, _, data = chunk.partition(b"\r\n\r\n")
        if data.endswith(b"\r\n"):
            data = data[:-2]
        headers = {}
        for line in head.decode("utf-8", "replace").split("\r\n"):
            k, _, v = line.partition(":")
            headers[k.strip().lower()] = v.strip()
        disp = headers.get("content-disposition", "")
        name = re.search(r'name="([^"]*)"', disp)
        filename = re.search(r'filename="([^"]*)"', disp)
        parts.append({
            "name": name.group(1) if name else None,
            "filename": filename.group(1) if filename else None,
            "contentType": headers.get("content-type"),
            "data": data,
        })
    return parts


class Handler(BaseHTTPRequestHandler):
    out = "."

    def log_message(self, format, *args):
        sys.stderr.write("stub %s %s\n" % (self.command, self.path))

    def reply(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        return self.headers.get("Authorization") == "token " + TOKEN

    def body(self):
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/v1/settings":
            return self.reply(200, {"maxScreenshots": 5})
        if path == "/v1/whoami":
            if not self.authorized():
                return self.reply(401, {"error": "invalid_token", "message": "Sign in again."})
            return self.reply(200, {"login": "ada-lovelace", "canWrite": True})
        if path == "/v2/products/resolve":
            if not self.authorized():
                return self.reply(401, {"error": "no_credential", "message": "Sign in with GitHub."})
            package = parse_qs(urlparse(self.path).query).get("package", [""])[0]
            return self.reply(200, {"products": [p for p in PRODUCTS if p["product"] in PACKAGES.get(package, [])]})
        if path == "/v2/products":
            if not self.authorized():
                return self.reply(401, {"error": "no_credential", "message": "Sign in with GitHub."})
            return self.reply(200, {"products": PRODUCTS})
        return self.reply(404, {"error": "not_found", "message": path})

    def do_POST(self):
        path = urlparse(self.path).path
        body = self.body()
        if path == "/v1/auth/device":
            code = uuid.uuid4().hex
            polls[code] = 0
            return self.reply(200, {"device_code": code, "user_code": "WDJB-MJHT",
                                    "verification_uri": "https://github.com/login/device", "interval": 1, "expires_in": 900})
        if path == "/v1/auth/device/poll":
            code = json.loads(body or b"{}").get("device_code")
            if code not in polls:
                return self.reply(400, {"error": "expired_token"})
            polls[code] += 1
            if polls[code] < 2:
                return self.reply(200, {"error": "authorization_pending"})
            return self.reply(200, {"access_token": TOKEN, "token_type": "bearer"})
        if path == "/v2/reports":
            return self.report(body)
        return self.reply(404, {"error": "not_found", "message": path})

    def report(self, body):
        stamp = time.strftime("%Y%m%dT%H%M%S")
        record = {"receivedAt": stamp, "contentType": self.headers.get("Content-Type"),
                  "authorization": "token [REDACTED]" if self.headers.get("Authorization") else None,
                  "origin": self.headers.get("Origin"), "bytes": len(body)}
        status, answer = self.check(body, record)
        record["status"] = status
        record["answer"] = answer
        os.makedirs(self.out, exist_ok=True)
        name = os.path.join(self.out, "request-%s-%s.json" % (stamp, uuid.uuid4().hex[:6]))
        with open(name, "w") as f:
            json.dump(record, f, indent=2)
        sys.stderr.write("stub report status=%s valid=%s parts=%s saved=%s\n" % (
            status, record.get("valid"), [p["name"] for p in record.get("parts", [])], name))
        return self.reply(status, answer)

    def check(self, body, record):
        if not self.authorized():
            return 401, {"error": "no_credential", "message": "A system client must sign in with GitHub."}
        parts = parse_multipart(body, self.headers.get("Content-Type"))
        if parts is None:
            return 400, {"error": "invalid_envelope", "message": "Expected multipart/form-data.", "path": ""}
        record["parts"] = [{"name": p["name"], "filename": p["filename"], "contentType": p["contentType"],
                            "bytes": len(p["data"]), "sha256": hashlib.sha256(p["data"]).hexdigest()} for p in parts]
        if not parts or parts[0]["name"] != "report":
            return 400, {"error": "invalid_envelope", "message": "The first part must be named report.", "path": ""}
        try:
            envelope = json.loads(parts[0]["data"])
        except ValueError as e:
            return 400, {"error": "invalid_envelope", "message": str(e), "path": ""}
        record["report"] = envelope
        errors = sorted(VALIDATOR.iter_errors(envelope), key=lambda e: list(e.absolute_path))
        record["valid"] = not errors
        record["schemaErrors"] = ["/" + "/".join(map(str, e.absolute_path)) + ": " + e.message for e in errors]
        if errors:
            e = errors[0]
            return 400, {"error": "invalid_envelope", "message": e.message, "path": "/" + "/".join(map(str, e.absolute_path))}
        product = next((p for p in PRODUCTS if p["product"] == envelope["product"]), None)
        if product is None:
            return 404, {"error": "unknown_product", "message": "No product %s." % envelope["product"]}
        listed = product.get("destinations", ["inbox"])
        chosen = envelope.get("routing", {}).get("destination")
        if chosen is not None and chosen not in listed:
            return 400, {"error": "invalid_envelope", "message": "%s has no destination %s." % (envelope["product"], chosen), "path": "/routing/destination"}
        files = {p["name"]: p for p in parts[1:]}
        for i, a in enumerate(envelope.get("attachments", [])):
            p = files.get(a["id"])
            if p is None:
                return 422, {"error": "missing_part", "message": "No part for %s." % a["id"], "path": "/attachments/%d" % i}
            if a.get("bytes") is not None and a["bytes"] != len(p["data"]):
                return 400, {"error": "invalid_envelope", "message": "bytes differs from the part", "path": "/attachments/%d/bytes" % i}
            ext = {"image/png": ".png", "image/jpeg": ".jpg"}.get(p["contentType"], ".bin")
            with open(os.path.join(self.out, "%s-%s%s" % (envelope["id"], a["id"], ext)), "wb") as f:
                f.write(p["data"])
        if envelope["id"] in receipts:
            return 200, dict(receipts[envelope["id"]], replayed=True)
        number[0] += 1
        receipt = {"id": envelope["id"], "number": number[0], "status": "new",
                   "statusUrl": "http://10.0.2.2:%d/r/%s#st_stub" % (self.server.server_address[1], envelope["id"]),
                   "deliveries": [{"adapter": a, "state": "delivered"} for a in ([chosen] if chosen else listed)], "replayed": False}
        receipts[envelope["id"]] = receipt
        return 201, receipt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8821)
    ap.add_argument("--out", default=os.path.join(os.environ.get("TMPDIR", "."), "capture-stub"))
    args = ap.parse_args()
    Handler.out = args.out
    os.makedirs(args.out, exist_ok=True)
    sys.stderr.write("stub relay on http://127.0.0.1:%d writing to %s\n" % (args.port, args.out))
    ThreadingHTTPServer(("0.0.0.0", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
