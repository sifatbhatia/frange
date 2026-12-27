"""Loopback gateway for the native Simulator reconnect smoke test."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer


class Gateway(BaseHTTPRequestHandler):
    def reply(self, payload, status=200):
        stream = isinstance(payload, str)
        data = (payload if stream else json.dumps(payload)).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply({"gateway": True, "ok": True})

    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer simulator":
            return self.reply({}, 401)
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        state = self.server
        if self.path == "/api/threads/steer" and state.remote and body == {"threadId": "demo", "text": "Shorter please"}:
            state.steered = True
            return self.reply({"status": "queued"})
        if self.path == "/api/threads/interrupt" and state.steered and body.get("threadId") == "demo":
            state.remote = False
            return self.reply({"ok": True})
        if self.path == "/api/uploads" and body.get("name") == "sample.txt" and body.get("base64") == "dGVzdA==":
            state.uploaded = True
            return self.reply({"id": "sample"})
        if self.path == "/copilotkit/agent/hermes/run" and state.uploaded and not state.started:
            parts = body["messages"][0]["content"]
            if parts[-1]["source"]["value"] == "upload:sample":
                if state.run_id is None:
                    state.run_id = body["runId"]
                    return self.reply("")
                if body["runId"] != state.run_id:
                    return self.reply({}, 409)
                state.started = True
                # Deliberately close before the approval is emitted.
                return self.reply('data: {"type":"RUN_STARTED","admissionId":"turn"}\n\n')
        if self.path == "/api/prompts/respond" and state.polled:
            if (body.get("promptId"), body.get("generation"), body.get("value")) == ("p", 9, "deny"):
                state.answered = True
                return self.reply({"status": "ok"})
        if self.path == "/api/threads/open" and body.get("sessionId") == "demo":
            result = dict(threadId="demo", sessionId="demo", running=state.started and not state.answered)
            if body.get("statusOnly"):
                if state.answered and not body.get("admissionId"):
                    state.remote = True
                    return self.reply(dict(result, running=True, prompts=[]))
                if body.get("admissionId") != "turn" or not state.started:
                    return self.reply({}, 409)
                if state.polled and not state.offline:
                    state.offline = True
                    return self.reply(dict(result, offlineFallback=True))
                state.polled = True
                return self.reply(dict(result, admissionId="turn", prompts=[] if state.answered else [
                    dict(kind="approval", prompt_id="p", execution_generation=9,
                         description="Allow this example?", command="echo example", choices=["once", "deny"])
                ]))
            messages = [dict(role="user", content=f"Example {i}") for i in range(260)]
            if state.answered and state.offline:
                messages.append(dict(role="assistant", content="Request declined"))
            if body.get("historyLimit") != 60:
                return self.reply({}, 400)
            cursor = body.get("historyCursor")
            end = int(cursor) if cursor else len(messages)
            begin = max(0, end - 60)
            return self.reply(dict(result, messages=messages[begin:end], historyReset=cursor is None,
                                   historyCursor=str(begin) if begin else None))
        self.reply({}, 400)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 18789), Gateway) as server:
        server.run_id = None
        server.remote = server.steered = False
        server.offline = server.uploaded = server.started = server.polled = server.answered = False
        server.serve_forever()
