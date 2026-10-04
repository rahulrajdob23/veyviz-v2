"""Controlled synthetic AI worker, reusing the repository's external processor tool.

Only workflow protocol is under test. Returned hits are fixtures, never inference.
TLS material arrives over stdin and is removed from private temporary files on exit.
"""
import hashlib
import importlib.util
import io
import json
import os
import socket
import ssl
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

configuration = json.loads(sys.stdin.readline())
module_path = Path.cwd() / "tools/forensics-mock-processor/forensics_mock_processor.py"
spec = importlib.util.spec_from_file_location("controlled_repository_processor", module_path)
processor = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = processor
spec.loader.exec_module(processor)
original_getaddrinfo = socket.getaddrinfo
socket.getaddrinfo = lambda host, *args, **kwargs: original_getaddrinfo(
    "127.0.0.1" if host == "fixture.example.test" else host, *args, **kwargs
)
temporary_paths = []


def temporary_pem(value):
    file = tempfile.NamedTemporaryFile(mode="w", suffix=".pem", delete=False)
    file.write(value)
    file.close()
    temporary_paths.append(file.name)
    return Path(file.name)


ca = temporary_pem(configuration.pop("ca"))
certificate = temporary_pem(configuration.pop("certificate"))
private_key = temporary_pem(configuration.pop("privateKey"))


def emit(value):
    print(json.dumps(value), flush=True)


class State(processor.ProcessorState):
    def append_job(self, record):
        super().append_job(record)
        if "payload" in record:
            emit({"event": "callback", "payload": record["payload"],
                  "status": record["response"]["status"]})

    def source_probe(self, url):
        context = ssl.create_default_context(cafile=str(ca))
        with urllib.request.urlopen(url, context=context, timeout=15) as response:
            content = response.read()
            sha = hashlib.sha256(content).hexdigest()
            expected = configuration["clipSha"] if url.endswith("clip.mp4") else configuration["faceSha"]
            if sha != expected:
                raise ValueError("Owned media fixture bytes differ from committed fixture")
            emit({"event": "media", "kind": "clip" if url.endswith("clip.mp4") else "face",
                  "bytes": len(content), "sha256": sha})
            return {"status": response.status, "sha256": sha}


state = State(callback_client=processor.CallbackClient(certificate, private_key, ca, 15),
              validate_source_urls=True, output_path=None,
              public_base_url=configuration["publicBaseUrl"])


def controlled_job(state, record, *_):
    """Decode proof is separate; fixture hits exercise the actual result contract."""
    try:
        state.source_probe(record["source"]["url"])
        state.source_probe(record["person"]["faceUrl"])
        common = {"searchId": record["searchId"], "taskId": record["taskId"]}
        person = record["person"]
        source = record["source"]
        send = lambda body: processor.post_callback(state, record["callbackUrl"], {**common, **body})
        send({"status": "queued"})
        time.sleep(.1)
        if person["personId"] == "person-error":
            send({"status": "error", "error": "Controlled synthetic worker failure"})
            return
        if person["personId"] == "person-empty":
            send({"status": "running", "results": []})
            send({"status": "done", "results": []})
            return
        def hit(index):
            return {"externalId": f"synthetic-{record['taskId']}-{index}",
                    "personId": person["personId"], "personName": person["personName"],
                    "cameraId": source["cameraId"], "zoneId": source["zoneId"],
                    "siteId": source["siteId"], "confidence": .93,
                    "capturedAt": configuration["capturedAt"],
                    "description": "Controlled synthetic workflow hit; no recognition accuracy claim"}
        send({"status": "running", "results": [hit(1)]})
        send({"status": "running", "results": [hit(2)]})
        send({"status": "done", "results": [hit(1), hit(2)]})
    except Exception as error:
        emit({"event": "failure", "type": type(error).__name__, "message": str(error)[:200]})


processor.process_job = controlled_job
base = processor.make_handler(state=state, queued_delay=0, running_delay=0, done_delay=0)


class AuthenticatedHandler(base):
    failures_remaining = configuration["failSubmissions"]

    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer " + configuration["processorToken"]:
            self._json_response(403, {"error": "Controlled worker credential required"})
            return
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            self._json_response(400, {"error": "Invalid fixture job JSON"})
            return
        self.rfile = io.BytesIO(raw)
        person_id = payload.get("person", {}).get("personId")
        # The actual adapter retries once inline; fail both submissions to force its durable retry.
        if person_id == "person-a" and AuthenticatedHandler.failures_remaining > 0:
            AuthenticatedHandler.failures_remaining -= 1
            emit({"event": "submission", "personId": person_id, "taskId": payload.get("taskId"), "httpStatus": 503})
            self._json_response(503, {"error": "Controlled first-attempt outage"})
            return
        emit({"event": "submission", "personId": person_id, "taskId": payload.get("taskId"), "httpStatus": 202})
        return super().do_POST()


server = ThreadingHTTPServer(("127.0.0.1", configuration["port"]), AuthenticatedHandler)
emit({"event": "ready", "layer": "controlled synthetic external AI processor"})
try:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    sys.stdin.readline()
finally:
    server.shutdown()
    server.server_close()
    for filename in temporary_paths:
        os.unlink(filename)
