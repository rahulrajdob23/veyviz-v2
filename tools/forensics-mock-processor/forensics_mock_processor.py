#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import ssl
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from uuid import uuid4


@dataclass
class CallbackClient:
    cert_path: Path
    key_path: Path
    ca_path: Path
    timeout_seconds: float

    def post_json(self, url: str, payload: dict[str, Any]) -> dict[str, Any]:
        context = ssl.create_default_context()
        context.load_verify_locations(cafile=str(self.ca_path))
        context.load_cert_chain(
            certfile=str(self.cert_path),
            keyfile=str(self.key_path),
        )

        request = urllib.request.Request(
            url=url,
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(
            request,
            context=context,
            timeout=self.timeout_seconds,
        ) as response:
            body = response.read().decode("utf-8", errors="replace")
            return {
                "status": response.getcode(),
                "body": body,
                "url": response.geturl(),
            }


class ProcessorState:
    def __init__(
        self,
        *,
        callback_client: CallbackClient,
        validate_source_urls: bool,
        output_path: Path | None,
        public_base_url: str,
    ) -> None:
        self.callback_client = callback_client
        self.validate_source_urls = validate_source_urls
        self.output_path = output_path
        self.public_base_url = public_base_url.rstrip("/")
        self.lock = threading.Lock()
        self.jobs: list[dict[str, Any]] = []

    def append_job(self, record: dict[str, Any]) -> None:
        with self.lock:
            self.jobs.append(record)
            if self.output_path:
                self.output_path.write_text(
                    json.dumps(self.jobs, indent=2),
                    encoding="utf-8",
                )

    def source_probe(self, url: str | None) -> dict[str, Any] | None:
        if not url:
            return None
        request = urllib.request.Request(url=url, method="GET")
        with urllib.request.urlopen(request, timeout=20) as response:
            response.read(64)
            return {
                "status": response.getcode(),
                "contentType": response.headers.get("Content-Type"),
                "contentLength": response.headers.get("Content-Length"),
                "url": response.geturl(),
            }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Managed mock forensics processor that accepts jobs and calls the "
            "Veyviz callback endpoint over mTLS."
        )
    )
    parser.add_argument("--listen-host", default="0.0.0.0")
    parser.add_argument("--listen-port", type=int, default=8765)
    parser.add_argument("--public-base-url", default="http://forensics-mock-processor:8765")
    parser.add_argument("--client-cert", required=True)
    parser.add_argument("--client-key", required=True)
    parser.add_argument("--ca-cert", required=True)
    parser.add_argument("--queued-delay", type=float, default=0.2)
    parser.add_argument("--running-delay", type=float, default=0.8)
    parser.add_argument("--done-delay", type=float, default=1.8)
    parser.add_argument("--timeout-seconds", type=float, default=20.0)
    parser.add_argument("--validate-source-urls", action="store_true")
    parser.add_argument(
        "--output",
        default="/tmp/forensics_mock_processor_jobs.json",
    )
    return parser.parse_args()


def make_handler(
    *,
    state: ProcessorState,
    queued_delay: float,
    running_delay: float,
    done_delay: float,
):
    class Handler(BaseHTTPRequestHandler):
        server_version = "VeyvizForensicsMock/1.0"

        def _json_response(self, status: int, payload: dict[str, Any]) -> None:
            data = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            if self.path.rstrip("/") == "/health":
                self._json_response(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "service": "forensics-mock-processor",
                        "publicBaseUrl": state.public_base_url,
                    },
                )
                return
            self._json_response(HTTPStatus.NOT_FOUND, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path.rstrip("/") != "/api/forensics/searches":
                self._json_response(HTTPStatus.NOT_FOUND, {"error": "not found"})
                return

            content_length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(content_length).decode("utf-8", errors="replace")
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                self._json_response(HTTPStatus.BAD_REQUEST, {"error": "invalid json"})
                return

            search_id = str(payload.get("searchId") or "").strip()
            task_id = str(payload.get("taskId") or "").strip()
            callback_url = str(payload.get("callbackUrl") or "").strip()
            person = payload.get("person") or {}
            source = payload.get("source") or {}
            tenant_id = str(payload.get("tenantId") or "").strip()
            if not search_id or not task_id or not callback_url:
                self._json_response(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "searchId, taskId, and callbackUrl are required"},
                )
                return

            job_id = f"mock-{uuid4().hex[:12]}"
            record: dict[str, Any] = {
                "receivedAt": time.time(),
                "searchId": search_id,
                "taskId": task_id,
                "tenantId": tenant_id,
                "callbackUrl": callback_url,
                "person": person,
                "source": source,
                "jobId": job_id,
            }
            state.append_job(record)

            threading.Thread(
                target=process_job,
                args=(
                    state,
                    record,
                    queued_delay,
                    running_delay,
                    done_delay,
                ),
                daemon=True,
            ).start()

            self._json_response(
                HTTPStatus.ACCEPTED,
                {
                    "accepted": True,
                    "job_id": job_id,
                    "processorBaseUrl": state.public_base_url,
                },
            )

        def log_message(self, format: str, *args: object) -> None:
            return

    return Handler


def post_callback(
    state: ProcessorState,
    callback_url: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    result = state.callback_client.post_json(callback_url, payload)
    entry = {
        "callbackAt": time.time(),
        "callbackUrl": callback_url,
        "payload": payload,
        "response": result,
    }
    state.append_job(entry)
    return result


def process_job(
    state: ProcessorState,
    record: dict[str, Any],
    queued_delay: float,
    running_delay: float,
    done_delay: float,
) -> None:
    callback_url = str(record["callbackUrl"])
    search_id = str(record["searchId"])
    task_id = str(record["taskId"])
    person = record.get("person") or {}
    source = record.get("source") or {}
    person_name = str(person.get("personName") or "Unknown Person")
    person_id = str(person.get("personId") or "unknown-person")
    camera_id = (
        str(source.get("cameraId") or "").strip() or "full_screen_cinemas_ground-Gate-cam-01"
    )
    zone_id = str(source.get("zoneId") or "").strip() or "full_screen_cinemas_ground-entrance"
    site_id = str(source.get("siteId") or "").strip() or "full_screen_cinemas"

    def safe_sleep(delay: float) -> None:
        if delay > 0:
            time.sleep(delay)

    try:
        safe_sleep(queued_delay)
        post_callback(
            state,
            callback_url,
            {
                "searchId": search_id,
                "taskId": task_id,
                "status": "queued",
            },
        )

        safe_sleep(max(0.0, running_delay - queued_delay))
        post_callback(
            state,
            callback_url,
            {
                "searchId": search_id,
                "taskId": task_id,
                "status": "running",
            },
        )

        source_probe = None
        face_probe = None
        if state.validate_source_urls:
            source_probe = state.source_probe(source.get("url"))
            face_probe = state.source_probe(person.get("faceUrl"))

        safe_sleep(max(0.0, done_delay - running_delay))
        description = "Managed mock processor returned a deterministic match."
        if source_probe:
            description = (
                "Managed mock processor verified source and returned a match. "
                f"source={source_probe.get('status')} face={face_probe.get('status') if face_probe else 'n/a'}"
            )

        result_payload: dict[str, Any] = {
            "searchId": search_id,
            "taskId": task_id,
            "status": "done",
            "results": [
                {
                    "externalId": f"result-{uuid4().hex[:10]}",
                    "personId": person_id,
                    "personName": person_name,
                    "confidence": 0.93,
                    "capturedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "cameraId": camera_id,
                    "cameraName": "Gate Cam 01",
                    "zoneId": zone_id,
                    "siteId": site_id,
                    "description": description,
                }
            ],
        }
        post_callback(state, callback_url, result_payload)
    except urllib.error.HTTPError as error:
        error_body = error.read().decode("utf-8", errors="replace")
        state.append_job(
            {
                "callbackFailureAt": time.time(),
                "searchId": search_id,
                "taskId": task_id,
                "status": error.code,
                "error": error_body,
            }
        )
    except Exception as error:
        try:
            post_callback(
                state,
                callback_url,
                {
                    "searchId": search_id,
                    "taskId": task_id,
                    "status": "error",
                    "error": str(error),
                },
            )
        except Exception:
            state.append_job(
                {
                    "callbackFailureAt": time.time(),
                    "searchId": search_id,
                    "taskId": task_id,
                    "error": str(error),
                }
            )


def main() -> None:
    args = parse_args()
    output_path = Path(args.output).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    state = ProcessorState(
        callback_client=CallbackClient(
            cert_path=Path(args.client_cert).resolve(),
            key_path=Path(args.client_key).resolve(),
            ca_path=Path(args.ca_cert).resolve(),
            timeout_seconds=args.timeout_seconds,
        ),
        validate_source_urls=args.validate_source_urls,
        output_path=output_path,
        public_base_url=args.public_base_url,
    )

    server = ThreadingHTTPServer(
        (args.listen_host, args.listen_port),
        make_handler(
            state=state,
            queued_delay=args.queued_delay,
            running_delay=args.running_delay,
            done_delay=args.done_delay,
        ),
    )
    print(
        json.dumps(
            {
                "listen": f"http://{args.listen_host}:{args.listen_port}",
                "publicBaseUrl": args.public_base_url.rstrip("/"),
                "output": str(output_path),
            },
            indent=2,
        ),
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
