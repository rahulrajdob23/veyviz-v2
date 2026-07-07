#!/usr/bin/env python3
"""
Publish Veyviz Redis external-publisher test events to tenant-scoped streams.

Secrets are intentionally supplied through environment variables or direct CLI
input at runtime. Do not commit Redis URLs containing passwords.
"""

from __future__ import annotations

import argparse
import json
import ssl
import sys
import time
import uuid
from dataclasses import dataclass
from os import environ
from typing import Iterable
from urllib.parse import unquote, urlparse

try:
    import redis
except ImportError:
    print(
        "Missing Python package 'redis'. Install it with: python -m pip install redis",
        file=sys.stderr,
    )
    raise


STREAMS = {
    "img:stream": "occupancy",
    "analytics:footfall": "footfall_data",
    "analytics:stream": "perimeter_data",
    "analytics:perimeter": "perimeter_data",
    "analytics:lnpr": "lnpr_data",
}


@dataclass(frozen=True)
class TenantPublisher:
    tenant_id: str
    redis_url: str
    username: str


@dataclass(frozen=True)
class CameraTarget:
    tenant_id: str
    agent_id: str
    camera_id: str


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Continuously publish test events to Veyviz tenant-scoped Redis streams. "
            "Use Ctrl+C to stop when --iterations 0 is used."
        )
    )
    parser.add_argument(
        "--tenant",
        action="append",
        default=[],
        metavar="TENANT_ID=ENV_OR_URL",
        help=(
            "Tenant publisher. Example: "
            "kgf-studio=VEYVIZ_REDIS_PUBLISHER_KGF_URL. "
            "The right side can be an environment variable name or rediss:// URL. "
            "Repeat for multiple tenants."
        ),
    )
    parser.add_argument(
        "--redis-url",
        default="",
        help="Single-tenant rediss:// URL. Prefer --tenant with env vars for secrets.",
    )
    parser.add_argument("--tenant-id", default="", help="Tenant id for --redis-url mode.")
    parser.add_argument(
        "--ca-cert",
        required=True,
        help="Path to veyviz-redis-ca.crt downloaded from the Redis publisher screen.",
    )
    parser.add_argument(
        "--streams",
        default="all",
        help="Comma-separated stream names, or 'all'. Default: all.",
    )
    parser.add_argument("--agent-prefix", default="external-ai-loop")
    parser.add_argument("--camera-count", type=int, default=5)
    parser.add_argument(
        "--camera",
        action="append",
        default=[],
        metavar="TENANT_ID=AGENT_ID:CAMERA_ID",
        help=(
            "Registered camera target for UI-visible proof. Repeat for multiple "
            "cameras or tenants. Example: "
            "kgf-studio=full_screen_cinemas_ground:Gate-cam-02."
        ),
    )
    parser.add_argument(
        "--require-camera-map",
        action="store_true",
        help=(
            "Fail unless every tenant publisher has at least one --camera mapping. "
            "Use this for dashboard/UI proof so events target real registered cameras."
        ),
    )
    parser.add_argument("--interval-ms", type=int, default=1000)
    parser.add_argument(
        "--iterations",
        type=int,
        default=60,
        help="Loop count. Use 0 for infinite loop.",
    )
    parser.add_argument("--maxlen", type=int, default=20000)
    parser.add_argument("--run-id", default="")
    parser.add_argument("--socket-timeout-sec", type=float, default=10.0)
    parser.add_argument(
        "--skip-hostname-check",
        action="store_true",
        help=(
            "Keep CA validation but skip hostname validation. This should not be "
            "needed after the Redis gateway certificate includes the Tailnet DNS name."
        ),
    )
    return parser.parse_args()


def username_from_url(redis_url: str) -> str:
    parsed = urlparse(redis_url)
    return unquote(parsed.username or "").strip()


def resolve_url(value: str) -> str:
    value = value.strip()
    if value.startswith("redis://") or value.startswith("rediss://"):
        return value
    env_value = environ.get(value, "").strip()
    if not env_value:
        raise ValueError(f"Environment variable {value} is empty or missing.")
    return env_value


def parse_publishers(args: argparse.Namespace) -> list[TenantPublisher]:
    publishers: list[TenantPublisher] = []

    for spec in args.tenant:
        if "=" not in spec:
            raise ValueError("--tenant must use TENANT_ID=ENV_OR_URL")
        tenant_id, url_source = spec.split("=", 1)
        tenant_id = tenant_id.strip()
        redis_url = resolve_url(url_source)
        username = username_from_url(redis_url)
        if not tenant_id:
            raise ValueError("--tenant tenant id is empty.")
        if not username:
            raise ValueError(f"Redis URL for tenant {tenant_id} does not include a username.")
        publishers.append(TenantPublisher(tenant_id, redis_url, username))

    if args.redis_url or args.tenant_id:
        if not args.redis_url or not args.tenant_id:
            raise ValueError("--redis-url and --tenant-id must be supplied together.")
        redis_url = resolve_url(args.redis_url)
        username = username_from_url(redis_url)
        if not username:
            raise ValueError("--redis-url does not include a username.")
        publishers.append(TenantPublisher(args.tenant_id.strip(), redis_url, username))

    if not publishers:
        raise ValueError("Supply at least one --tenant TENANT_ID=ENV_OR_URL.")
    return publishers


def selected_streams(raw: str) -> list[str]:
    if raw.strip().lower() == "all":
        return list(STREAMS.keys())
    streams = [item.strip() for item in raw.split(",") if item.strip()]
    unknown = [item for item in streams if item not in STREAMS]
    if unknown:
        raise ValueError(f"Unknown streams: {', '.join(unknown)}")
    return streams


def parse_camera_targets(raw_targets: Iterable[str]) -> dict[str, list[CameraTarget]]:
    targets: dict[str, list[CameraTarget]] = {}
    for raw in raw_targets:
        if "=" not in raw:
            raise ValueError("--camera must use TENANT_ID=AGENT_ID:CAMERA_ID")
        tenant_id, camera_spec = raw.split("=", 1)
        if ":" not in camera_spec:
            raise ValueError("--camera must use TENANT_ID=AGENT_ID:CAMERA_ID")
        agent_id, camera_id = camera_spec.split(":", 1)
        target = CameraTarget(
            tenant_id=tenant_id.strip(),
            agent_id=agent_id.strip(),
            camera_id=camera_id.strip(),
        )
        if not target.tenant_id or not target.agent_id or not target.camera_id:
            raise ValueError("--camera tenant id, agent id, and camera id are required.")
        targets.setdefault(target.tenant_id, []).append(target)
    return targets


def validate_camera_targets(
    publishers: Iterable[TenantPublisher],
    camera_targets: dict[str, list[CameraTarget]],
    require_camera_map: bool,
) -> None:
    publisher_tenants = {publisher.tenant_id for publisher in publishers}
    unknown_tenants = sorted(set(camera_targets) - publisher_tenants)
    if unknown_tenants:
        raise ValueError(
            "--camera supplied for tenant(s) without a matching --tenant: "
            + ", ".join(unknown_tenants)
        )
    if require_camera_map:
        missing = sorted(tenant for tenant in publisher_tenants if not camera_targets.get(tenant))
        if missing:
            raise ValueError(
                "--require-camera-map needs at least one --camera for tenant(s): "
                + ", ".join(missing)
            )


def validate_hostname_check_policy(require_camera_map: bool, skip_hostname_check: bool) -> None:
    if require_camera_map and skip_hostname_check:
        raise ValueError(
            "--skip-hostname-check cannot be used with --require-camera-map. "
            "UI-visible proof must verify the Redis Tailnet hostname."
        )


def connect(redis_url: str, ca_cert: str, socket_timeout: float, skip_hostname_check: bool) -> redis.Redis:
    return redis.from_url(
        redis_url,
        ssl_cert_reqs=ssl.CERT_REQUIRED,
        ssl_ca_certs=ca_cert,
        ssl_check_hostname=not skip_hostname_check,
        socket_timeout=socket_timeout,
        socket_connect_timeout=socket_timeout,
        decode_responses=True,
    )


def payload_for(
    kind: str,
    tenant_id: str,
    agent_id: str,
    camera_id: str,
    run_id: str,
    sequence: int,
) -> dict:
    now_ms = int(time.time() * 1000)
    registry_id = f"{agent_id}-{camera_id}"
    base = {
        "kind": kind,
        "tenant_id": tenant_id,
        "tenantId": tenant_id,
        "agent_id": agent_id,
        "agentId": agent_id,
        "camera_id": camera_id,
        "cameraId": camera_id,
        "registry_id": registry_id,
        "registryId": registry_id,
        "canary": True,
        "source": "external-ai-loop",
        "run_id": run_id,
        "sequence": sequence,
        "ts": now_ms,
    }
    if kind == "occupancy":
        base["people_count"] = sequence % 75
        base["video_ts_ms"] = now_ms
        base["wall_ts"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now_ms / 1000))
        base["zones_now"] = "external_loop_zone"
        base["overcrowd"] = (sequence % 75) > 50
    elif kind == "footfall_data":
        base["data"] = [
            {
                "line_entrance_id": 1,
                "name": "external_loop_entry",
                "in": sequence % 7,
                "out": sequence % 3,
                "is_mall_entry": True,
                "is_floor_entry": False,
                "is_stall_entry": False,
                "is_passage": False,
                "lineId": "external_loop_entry",
                "sourceEventId": f"{run_id}:footfall:{sequence}",
            }
        ]
    elif kind == "perimeter_data":
        base["data"] = [
            {
                "perimeter_id": 1,
                "name": "external_loop_zone",
                "occupancy": sequence % 75,
                "is_stall": False,
                "is_passage": True,
                "polygonId": "external_loop_zone",
                "eventId": f"{run_id}:perimeter:{sequence}",
            }
        ]
    elif kind == "lnpr_data":
        base["data"] = [
            {
                "plate_text": f"CAN{sequence % 10000:04d}",
                "confidence": 0.99,
                "direction": "inbound",
                "bbox": [0.35, 0.4, 0.15, 0.12],
                "watchlist_status": "unknown",
                "watchlist_label": "External loop canary",
                "vehicle_class": "sedan",
            }
        ]
    return base


def publish_once(
    client: redis.Redis,
    publisher: TenantPublisher,
    streams: Iterable[str],
    agent_prefix: str,
    camera_count: int,
    camera_targets: dict[str, list[CameraTarget]],
    maxlen: int,
    run_id: str,
    sequence: int,
) -> list[tuple[str, str]]:
    tenant_targets = camera_targets.get(publisher.tenant_id) or []
    if tenant_targets:
        target = tenant_targets[sequence % len(tenant_targets)]
        agent_id = target.agent_id
        camera_id = target.camera_id
    else:
        camera_id = f"loop-camera-{sequence % max(1, camera_count):03d}"
        agent_id = f"{agent_prefix}-{publisher.tenant_id}"
    published: list[tuple[str, str]] = []
    for stream in streams:
        full_stream = f"tenant:{publisher.tenant_id}:{stream}"
        meta = payload_for(STREAMS[stream], publisher.tenant_id, agent_id, camera_id, run_id, sequence)
        message_id = client.xadd(
            full_stream,
            {
                "publisher_username": publisher.username,
                "meta": json.dumps(meta, separators=(",", ":")),
            },
            maxlen=maxlen,
            approximate=True,
        )
        published.append((full_stream, message_id))
    return published


def main() -> int:
    args = parse_args()
    run_id = args.run_id.strip() or f"manual-ui-{uuid.uuid4().hex[:10]}"
    streams = selected_streams(args.streams)
    publishers = parse_publishers(args)
    camera_targets = parse_camera_targets(args.camera)
    validate_camera_targets(publishers, camera_targets, args.require_camera_map)
    validate_hostname_check_policy(args.require_camera_map, args.skip_hostname_check)
    clients = {
        publisher.tenant_id: connect(
            publisher.redis_url,
            args.ca_cert,
            args.socket_timeout_sec,
            args.skip_hostname_check,
        )
            for publisher in publishers
    }

    for publisher in publishers:
        mapped_cameras = camera_targets.get(publisher.tenant_id) or []
        if mapped_cameras:
            camera_summary = ", ".join(
                f"{target.agent_id}:{target.camera_id}" for target in mapped_cameras
            )
        else:
            camera_summary = (
                f"synthetic {args.agent_prefix}-{publisher.tenant_id}/"
                f"loop-camera-000..{max(0, args.camera_count - 1):03d}"
            )
        pong = clients[publisher.tenant_id].ping()
        print(
            f"connected tenant={publisher.tenant_id} username={publisher.username} "
            f"ping={pong} cameras={camera_summary}",
            flush=True,
        )

    sequence = 0
    try:
        while args.iterations == 0 or sequence < args.iterations:
            for publisher in publishers:
                published = publish_once(
                    clients[publisher.tenant_id],
                    publisher,
                    streams,
                    args.agent_prefix,
                    args.camera_count,
                    camera_targets,
                    args.maxlen,
                    run_id,
                    sequence,
                )
                summary = ", ".join(f"{stream}:{message_id}" for stream, message_id in published)
                print(
                    f"published run_id={run_id} tenant={publisher.tenant_id} sequence={sequence} {summary}",
                    flush=True,
                )
            sequence += 1
            if args.interval_ms > 0:
                time.sleep(args.interval_ms / 1000)
    except KeyboardInterrupt:
        print("stopped by Ctrl+C", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR {exc}", file=sys.stderr)
        raise SystemExit(1)
