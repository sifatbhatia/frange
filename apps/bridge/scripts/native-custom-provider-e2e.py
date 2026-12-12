"""Disposable native provider API exercise; run with the local fork on PYTHONPATH."""
import os
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

os.environ["HERMES_HOME"] = tempfile.mkdtemp(prefix="frange-provider-home-")
os.environ["HERMES_DISABLE_LAZY_INSTALLS"] = "1"

from starlette.applications import Starlette
from starlette.testclient import TestClient
from tui_gateway.frange import routes_providers as routes

root = Path(os.environ["HERMES_HOME"])
registered = []
routes.register_provider_routes(registered)

class FakeProvider(BaseHTTPRequestHandler):
    def do_GET(self):
        assert self.path == "/v1/models"
        assert self.headers.get("Authorization") == "Bearer fake-key"
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"fake-model"}]}')

    def log_message(self, *_args):
        pass

provider = ThreadingHTTPServer(("127.0.0.1", 0), FakeProvider)
threading.Thread(target=provider.serve_forever, daemon=True).start()
with patch.object(routes, "_profile_home", return_value=root):
    with TestClient(Starlette(routes=registered)) as client:
        url = f"http://127.0.0.1:{provider.server_port}/v1"
        response = client.post("/api/providers/custom", json={"base_url": url, "api_key": "fake-key"})
        assert response.status_code == 200, response.text
        saved = response.json()["providers"][0]
        assert saved["name"] == f"local-{provider.server_port}" and saved["models"] == {"fake-model": {}}
        assert "fake-key" not in response.text
        edited = client.post("/api/providers/custom", json={"originalName": saved["name"], "base_url": "https://raon-api.krafton.ai/v2", "discover_models": False})
        assert edited.status_code == 200 and edited.json()["providers"][0]["name"] == saved["name"]
        added = client.post("/api/providers/custom", json={"base_url": "https://raon-api.krafton.ai/v1", "discover_models": False})
        assert added.status_code == 200 and added.json()["providers"][1]["name"] == "raon-api"
        duplicate = client.post("/api/providers/custom", json={"base_url": "https://raon-api.krafton.ai/v1", "discover_models": False})
        assert duplicate.status_code == 200 and duplicate.json()["providers"][2]["name"] == "raon-api-2"
        invalid = client.post("/api/providers/custom", json={"base_url": "file:///not-an-api"})
        assert invalid.status_code == 400
        assert len(client.get("/api/providers/custom").json()["providers"]) == 3
provider.shutdown()
print("native provider e2e passed: automatic naming and collisions, model discovery, edit, invalid URL, secret omission")
