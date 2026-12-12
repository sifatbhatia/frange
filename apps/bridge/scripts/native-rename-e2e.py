"""Isolated ASGI exercise of the native Frange rename route with a fake gateway.

Run with the local fork on PYTHONPATH and its existing Python environment. No live
gateway, credentials or real session mutations are used. Missing title, Bot Chat,
revision conflicts and unknown execution must all fail without replay.
"""
import os
import tempfile

os.environ["HERMES_HOME"] = tempfile.mkdtemp(prefix="frange-rename-home-")
os.environ["HERMES_DISABLE_LAZY_INSTALLS"] = "1"

from starlette.applications import Starlette
from starlette.testclient import TestClient
from tui_gateway.frange import routes_threads as routes

state = {"title": "Before", "revision": 4, "mutations": []}


async def rpc(method, params, *, profile=None):
    if method == "session.resume":
        return {"session_id": params["session_id"], "info": {"title": state["title"]},
                "revision": state["revision"], "execution_generation": 2}
    assert method == "session.mutate"
    state["mutations"].append(params)
    if params["session_id"] == "unknown":
        raise routes.RpcError("unknown_execution")
    if params["expected_revision"] != state["revision"]:
        raise routes.RpcError("revision_conflict")
    state["title"] = params["payload"]["title"]
    state["revision"] += 1
    return {"session_id": params["session_id"], "title": state["title"], "revision": state["revision"]}


class Registry:
    def get(self, _): return None
    def by_session(self, _): return None


class Sink:
    def invalidate(self, _): pass
    def publish(self, _): pass


routes.dispatch_rpc = rpc
routes.get_registry = lambda: Registry()
routes.learn_fences = lambda *_: None
registered = []
import inspect
extras = {}
if "external_agents" in inspect.signature(routes.register_thread_routes).parameters:
    extras = dict(external_agents=Sink(), delete_external=Sink())
routes.register_thread_routes(registered, cache=Sink(), hub=Sink(), **extras)
app = Starlette(routes=registered)
with TestClient(app) as client:
    snapshot = client.get("/api/threads/rename", params={"sessionId": "one"}).json()
    saved = client.post("/api/threads/rename", json={**snapshot, "title": "After"})
    assert saved.status_code == 200 and saved.json()["title"] == "After"
    assert state["mutations"][-1]["operation"] == "rename"
    assert client.post("/api/threads/rename", json={**snapshot, "title": "Stale"}).status_code == 409
    count = len(state["mutations"])
    assert client.post("/api/threads/rename", json={**snapshot, "sessionId": "unknown", "title": "No replay"}).status_code == 409
    assert len(state["mutations"]) == count + 1
    state["title"] = "Bot Chat"
    count = len(state["mutations"])
    assert client.post("/api/threads/rename", json={**snapshot, "title": "Protected"}).status_code == 400
    state["title"] = None
    assert client.post("/api/threads/rename", json={**snapshot, "title": "Unverified"}).status_code == 409
    assert len(state["mutations"]) == count
print("native rename ASGI: success, conflict, unknown execution and Bot Chat protection passed")
