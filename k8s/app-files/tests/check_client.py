"""Run in the two disposable pods created by mesh.sh."""

import json
import sys
from http.client import HTTPConnection

mode, name = sys.argv[1:]
service = "files.app-files.svc.cluster.local"
path = "/published/" + name
payload = b"Files mesh transfer"
identity_headers = {"Callsign": "PLAYWRIGHTADMIN", "X-Files-User": "PLAYWRIGHTADMIN", "X-Files-Group": "publishers"}


def request(method, url, headers=None, host=service, port=80):
    client = HTTPConnection(host, port, timeout=5)
    try:
        client.request(method, url, headers=headers or {})
        response = client.getresponse()
        return response.status, response.headers, response.read()
    finally:
        client.close()


if mode == "disabled":
    for headers in ({}, identity_headers):
        status, _, _ = request("GET", path, headers)
        assert status in (401, 403), status
    print("Unmeshed client denied")
else:
    status, _, body = request("GET", "/published/?ls")
    assert status == 200 and name in [item["href"] for item in json.loads(body)["files"]]
    status, _, body = request("GET", path)
    assert status == 200 and body == payload
    status, meta, body = request("HEAD", path)
    assert status == 200 and int(meta["Content-Length"]) == len(payload) and not body
    status, meta, body = request("GET", path, {"Range": "bytes=0-4"})
    assert status == 206 and body == payload[:5] and meta["Content-Range"] == f"bytes 0-4/{len(payload)}"
    for method in ("PUT", "DELETE", "POST", "MOVE", "PROPFIND"):
        status, _, _ = request(method, path, identity_headers)
        assert status in (401, 403, 404, 405), (method, status)
    for service_name, port, url in [
        ("files-browser", 80, path),
        ("files-browser", 3925, "/internal/accounts"),
        ("files-integration", 8015, "/internal/access"),
        ("files-integration", 8015, "/api/v2/description/en"),
    ]:
        status, _, _ = request("GET", url, identity_headers, f"{service_name}.app-files.svc.cluster.local", port)
        assert status in (401, 403, 404), (service_name, status)
    assert request("GET", path)[2] == payload
    print("Meshed client verified listing, raw bytes, HEAD, Range and access restrictions")
