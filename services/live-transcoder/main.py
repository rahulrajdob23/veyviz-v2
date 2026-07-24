from __future__ import annotations

import json
import os
import re
import signal
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from threading import Thread
from typing import Any


def log_event(event: str, **payload: Any) -> None:
    print(json.dumps({"event": event, **payload}, separators=(",", ":")), flush=True)


def env_int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def env_float(name: str, default: float) -> float:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def env_auto_int(name: str, default: int, minimum: int = 0) -> int:
    raw = os.getenv(name, "").strip().lower()
    if not raw or raw == "auto" or raw == "source":
        return default
    try:
        parsed = int(raw)
    except ValueError:
        return default
    return max(minimum, parsed)


def env_transcode_capacity(name: str, fallback: int) -> int:
    raw = os.getenv(name, "").strip().lower()
    if not raw or raw == "auto":
        return max(1, fallback)
    try:
        return max(1, int(raw))
    except ValueError:
        return fallback


def normalize_path(value: str) -> str:
    return value.strip().lstrip("/")


def join_rtsp_url(base: str, path: str) -> str:
    return f"{base.rstrip('/')}/{normalize_path(path)}"


def build_publish_url(base: str, path: str, token: str) -> str:
    quoted = urllib.parse.quote(token, safe="")
    return f"{join_rtsp_url(base, path)}?jwt={quoted}"


def build_read_url(base: str, path: str, token: str) -> str:
    quoted = urllib.parse.quote(token, safe="")
    return f"{join_rtsp_url(base, path)}?jwt={quoted}"


def sanitize_log_line(value: str) -> str:
    redacted = re.sub(r"(jwt=)[^&\s]+", r"\1[REDACTED]", value, flags=re.IGNORECASE)
    return re.sub(r"(rtsp://)[^/@\s]+@", r"\1[REDACTED]@", redacted, flags=re.IGNORECASE)


def is_browser_safe_h264(probe: dict[str, str]) -> bool:
    codec_name = probe.get("codec_name", "").strip().lower()
    pix_fmt = probe.get("pix_fmt", "").strip().lower()
    return codec_name == "h264" and pix_fmt == "yuv420p"


def transcode_decision_from_tracks(tracks: list[str] | None) -> tuple[bool, dict[str, str]] | None:
    normalized = [track.strip().lower() for track in tracks or [] if track.strip()]
    if not normalized:
        return None
    first = normalized[0]
    if first in {"h265", "hevc"}:
        return True, {"codec_name": "hevc", "pix_fmt": "track_hint"}
    if first in {"h264", "avc", "avc1"}:
        # MediaMTX track names do not include pixel format/profile details.
        # H264 still needs ffprobe so sd_h264 compatibility output does not
        # pass through a browser-hostile source such as a non-yuv420p stream.
        return None
    return None


@dataclass(frozen=True)
class CameraEntry:
    tenant_id: str
    agent_id: str
    camera_id: str
    source_path: str
    target_path: str

    @property
    def target_variant(self) -> str:
        return self.target_path.rsplit("/", 1)[-1]


@dataclass(frozen=True)
class Settings:
    manifest_path: Path
    api_base: str
    internal_token: str
    source_rtsp_base: str
    publish_rtsp_base: str
    ffmpeg_bin: str
    ffprobe_bin: str
    poll_ms: int
    source_ready_debounce_sec: float
    source_missing_confirm_sec: float
    source_absence_grace_sec: int
    retry_backoff_sec: int
    probe_timeout_sec: float
    probe_retry_attempts: int
    probe_retry_interval_sec: float
    http_timeout_sec: float
    transcode_preset: str
    gop_frames: int
    transcode_threads: int
    transcode_crf: int
    transcode_maxrate_kbps: int
    transcode_bufsize_kbps: int
    ffmpeg_log_level: str
    stderr_tail_lines: int
    ca_cert_path: str
    owner_id: str = ""
    ownership_ttl_ms: int = 15_000
    max_workers: int = 2
    sd_h264_max_active_transcodes: int = 2
    sd_h264_target_fps: int = 0
    sd_h264_max_width: int = 0
    video_filter: str = ""
    restart_budget_count: int = 3
    restart_budget_window_sec: float = 300.0
    circuit_breaker_sec: float = 120.0

    @classmethod
    def load(cls) -> "Settings":
        return cls(
            manifest_path=Path(
                os.getenv(
                    "LIVE_TRANSCODER_CAMERAS_FILE",
                    "/run/runtime-config/live-transcoder-cameras.json",
                )
            ),
            api_base=os.getenv(
                "LIVE_TRANSCODER_API_BASE", "https://api-gateway-core:3443"
            ).rstrip("/"),
            internal_token=os.getenv("INTERNAL_SERVICE_TOKEN", "").strip(),
            source_rtsp_base=os.getenv(
                "MEDIA_MTX_RTSP_BASE", "rtsp://mediamtx:8554"
            ).rstrip("/"),
            publish_rtsp_base=os.getenv(
                "LIVE_TRANSCODER_PUBLISH_RTSP_BASE", "rtsp://mediamtx:8554"
            ).rstrip("/"),
            ffmpeg_bin=os.getenv("LIVE_TRANSCODER_FFMPEG_BIN", "ffmpeg"),
            ffprobe_bin=os.getenv("LIVE_TRANSCODER_FFPROBE_BIN", "ffprobe"),
            poll_ms=max(250, env_int("LIVE_TRANSCODER_POLL_MS", 1000)),
            source_ready_debounce_sec=max(
                0.0, env_float("LIVE_TRANSCODER_SOURCE_READY_DEBOUNCE_SEC", 2.0)
            ),
            source_missing_confirm_sec=max(
                0.0, env_float("LIVE_TRANSCODER_SOURCE_MISSING_CONFIRM_SEC", 2.0)
            ),
            source_absence_grace_sec=max(
                1, env_int("LIVE_TRANSCODER_SOURCE_ABSENCE_GRACE_SEC", 15)
            ),
            retry_backoff_sec=max(
                1, env_int("LIVE_TRANSCODER_RETRY_BACKOFF_SEC", 3)
            ),
            probe_timeout_sec=max(
                1.0, env_float("LIVE_TRANSCODER_PROBE_TIMEOUT_SEC", 8.0)
            ),
            probe_retry_attempts=max(
                1, env_int("LIVE_TRANSCODER_PROBE_RETRY_ATTEMPTS", 2)
            ),
            probe_retry_interval_sec=max(
                0.1, env_float("LIVE_TRANSCODER_PROBE_RETRY_INTERVAL_SEC", 1.0)
            ),
            http_timeout_sec=max(
                1.0, env_float("LIVE_TRANSCODER_HTTP_TIMEOUT_SEC", 5.0)
            ),
            transcode_preset=os.getenv(
                "LIVE_TRANSCODER_PRESET", "ultrafast"
            ).strip()
            or "ultrafast",
            gop_frames=max(15, env_int("LIVE_TRANSCODER_GOP_FRAMES", 30)),
            transcode_threads=max(
                1, env_int("LIVE_TRANSCODER_THREADS", 2)
            ),
            transcode_crf=max(
                18, min(35, env_int("LIVE_TRANSCODER_CRF", 28))
            ),
            transcode_maxrate_kbps=max(
                1000, env_int("LIVE_TRANSCODER_MAXRATE_KBPS", 6000)
            ),
            transcode_bufsize_kbps=max(
                2000, env_int("LIVE_TRANSCODER_BUFSIZE_KBPS", 12000)
            ),
            ffmpeg_log_level=os.getenv(
                "LIVE_TRANSCODER_FFMPEG_LOGLEVEL", "error"
            ).strip()
            or "error",
            stderr_tail_lines=max(
                1, env_int("LIVE_TRANSCODER_STDERR_TAIL_LINES", 20)
            ),
            ca_cert_path=os.getenv(
                "LIVE_TRANSCODER_CA_CERT_FILE", "/run/internal-http-pki/internal-http-ca.crt"
            ).strip(),
            owner_id=(
                re.sub(
                    r"[^A-Za-z0-9._-]",
                    "-",
                    (
                        os.getenv("LIVE_TRANSCODER_POD_UID", "").strip()
                        or os.getenv("HOSTNAME", "").strip()
                        or "live-transcoder"
                    ),
                )[:140]
                + f".{uuid.uuid4().hex}"
            ),
            ownership_ttl_ms=max(5_000, min(60_000, env_int("LIVE_TRANSCODER_OWNERSHIP_TTL_MS", 15_000))),
            max_workers=max(1, env_int("LIVE_TRANSCODER_MAX_WORKERS", 2)),
            sd_h264_max_active_transcodes=env_transcode_capacity(
                "SD_H264_MAX_ACTIVE_TRANSCODES",
                max(1, env_int("LIVE_TRANSCODER_MAX_WORKERS", 2)),
            ),
            sd_h264_target_fps=env_auto_int("SD_H264_TARGET_FPS", 0, minimum=1),
            sd_h264_max_width=env_auto_int("SD_H264_MAX_WIDTH", 0, minimum=160),
            video_filter=os.getenv("LIVE_TRANSCODER_VIDEO_FILTER", "").strip(),
            restart_budget_count=max(
                1, env_int("LIVE_TRANSCODER_RESTART_BUDGET_COUNT", 3)
            ),
            restart_budget_window_sec=max(
                1.0, env_float("LIVE_TRANSCODER_RESTART_BUDGET_WINDOW_SEC", 300.0)
            ),
            circuit_breaker_sec=max(
                1.0, env_float("LIVE_TRANSCODER_CIRCUIT_BREAKER_SEC", 120.0)
            ),
        )


@dataclass(frozen=True)
class TargetClaim:
    source_path: str
    target_path: str
    owner_id: str
    claim_id: str
    fence: int
    expires_at_ms: int
    acquired: bool


@dataclass(frozen=True)
class SourceState:
    ready_paths: set[str]
    demand_paths: set[str]
    tracks_by_path: dict[str, list[str]]
    claims_by_source: dict[str, TargetClaim] = field(default_factory=dict)
    ownership_mode: str = "legacy"
    control_unavailable: bool = False

    @property
    def owned_paths(self) -> set[str]:
        return set(self.claims_by_source)


class ApiClient:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._base = settings.api_base
        self._token = settings.internal_token
        self._timeout = settings.http_timeout_sec
        self._ssl_context = self._build_ssl_context(settings.ca_cert_path)

    def ready_sources(self, paths: list[str]) -> set[str]:
        entries = [
            CameraEntry(
                tenant_id="",
                agent_id="",
                camera_id="",
                source_path=normalize_path(path),
                target_path="",
            )
            for path in paths
        ]
        return self.source_state(entries, {}, set()).ready_paths

    def source_state(
        self,
        entries: list[CameraEntry],
        previous_claims: dict[str, TargetClaim] | None = None,
        claim_ineligible_paths: set[str] | None = None,
    ) -> SourceState:
        previous_claims = previous_claims or {}
        claim_ineligible_paths = claim_ineligible_paths or set()
        coordinated_entries = [
            entry
            for entry in entries
            if (
                entry.tenant_id
                and entry.agent_id
                and entry.camera_id
                and entry.target_path
            )
        ]
        ownership_payload = (
            {
                "ownerId": self._settings.owner_id,
                "claimTtlMs": self._settings.ownership_ttl_ms,
                "totalLimit": min(100, self._settings.max_workers),
                "sdH264Limit": min(100, self._settings.sd_h264_max_active_transcodes),
                "previousClaims": [
                    {"targetPath": claim.target_path, "claimId": claim.claim_id}
                    for claim in previous_claims.values()
                ],
            }
            if coordinated_entries
            else {}
        )
        payload = self._post_json(
            "/api/internal/live-transcoder/ready-sources",
            {
                **ownership_payload,
                "paths": [normalize_path(entry.source_path) for entry in entries],
                "entries": [
                    {
                        "tenantId": entry.tenant_id,
                        "agentId": entry.agent_id,
                        "cameraId": entry.camera_id,
                        "sourcePath": normalize_path(entry.source_path),
                        "targetPath": normalize_path(entry.target_path),
                        "claimEligible": entry.source_path not in claim_ineligible_paths,
                    }
                    for entry in coordinated_entries
                ],
            },
        )
        data = payload.get("data", {})
        ready = data.get("readyPaths", [])
        demand = data.get("demandPaths", [])
        ownership_mode = str(data.get("ownershipMode", "legacy")).strip().lower()
        claims_payload = data.get("claims", [])
        tracks_payload = data.get("tracksByPath", {})
        ready_paths = {
            normalize_path(str(path))
            for path in ready
            if isinstance(ready, list) and isinstance(path, str) and path.strip()
        }
        demand_paths = {
            normalize_path(str(path))
            for path in demand
            if isinstance(demand, list) and isinstance(path, str) and path.strip()
        }
        claims_by_source: dict[str, TargetClaim] = {}
        if ownership_mode == "coordinated":
            if not isinstance(claims_payload, list):
                raise RuntimeError("invalid coordinated ownership response")
            for raw_claim in claims_payload:
                if not isinstance(raw_claim, dict):
                    raise RuntimeError("invalid transcoder claim response")
                source_path = normalize_path(str(raw_claim.get("sourcePath", "")))
                target_path = normalize_path(str(raw_claim.get("targetPath", "")))
                owner_id = str(raw_claim.get("ownerId", "")).strip()
                claim_id = str(raw_claim.get("claimId", "")).strip()
                try:
                    fence = int(raw_claim.get("fence", 0))
                    expires_at_ms = int(raw_claim.get("expiresAt", 0))
                except (TypeError, ValueError):
                    raise RuntimeError("invalid transcoder claim response")
                if (
                    not source_path
                    or not target_path
                    or owner_id != self._settings.owner_id
                    or not claim_id
                    or fence < 1
                    or expires_at_ms <= 0
                ):
                    raise RuntimeError("invalid transcoder claim response")
                claims_by_source[source_path] = TargetClaim(
                    source_path=source_path,
                    target_path=target_path,
                    owner_id=owner_id,
                    claim_id=claim_id,
                    fence=fence,
                    expires_at_ms=expires_at_ms,
                    acquired=bool(raw_claim.get("acquired")),
                )
        else:
            claims_by_source = {
                normalize_path(entry.source_path): TargetClaim(
                    source_path=normalize_path(entry.source_path),
                    target_path=normalize_path(entry.target_path),
                    owner_id="legacy",
                    claim_id="legacy",
                    fence=0,
                    expires_at_ms=int(time.time() * 1000) + self._settings.ownership_ttl_ms,
                    acquired=False,
                )
                for entry in entries
            }
        tracks_by_path: dict[str, list[str]] = {}
        if isinstance(tracks_payload, dict):
            for path, tracks in tracks_payload.items():
                if not isinstance(path, str) or not isinstance(tracks, list):
                    continue
                normalized_path = normalize_path(path)
                normalized_tracks = [
                    str(track).strip()
                    for track in tracks
                    if isinstance(track, str) and track.strip()
                ]
                if normalized_path and normalized_tracks:
                    tracks_by_path[normalized_path] = normalized_tracks
        return SourceState(
            ready_paths=ready_paths,
            demand_paths=demand_paths,
            claims_by_source=claims_by_source,
            tracks_by_path=tracks_by_path,
            ownership_mode=ownership_mode,
            control_unavailable=bool(data.get("controlUnavailable")),
        )

    def publish_ticket(self, entry: CameraEntry, claim: TargetClaim | None = None) -> dict[str, str]:
        claim_payload = {} if claim is None or claim.fence < 1 else {
            "ownerId": claim.owner_id,
            "claimId": claim.claim_id,
            "fence": claim.fence,
            "takeover": claim.acquired,
        }
        payload = self._post_json(
            "/api/internal/live-transcoder/publish-ticket",
            {
                "tenantId": entry.tenant_id,
                "agentId": entry.agent_id,
                "cameraId": entry.camera_id,
                "sourcePath": entry.source_path,
                "targetPath": entry.target_path,
                **claim_payload,
            },
        )
        data = payload.get("data", {})
        if not isinstance(data, dict):
            raise RuntimeError("invalid publish-ticket response")
        token = str(data.get("token", "")).strip()
        path = normalize_path(str(data.get("path", "")))
        if not token or not path:
            raise RuntimeError("publish-ticket response missing token or path")
        return {
            "token": token,
            "path": path,
            "expiresAt": str(data.get("expiresAt", "")).strip(),
            "refreshAt": str(data.get("refreshAt", "")).strip(),
        }

    def release_claims(self, claims: dict[str, TargetClaim]) -> None:
        coordinated = [claim for claim in claims.values() if claim.fence > 0]
        if not coordinated:
            return
        self._post_json(
            "/api/internal/live-transcoder/release-claims",
            {
                "ownerId": self._settings.owner_id,
                "claims": [
                    {"targetPath": claim.target_path, "claimId": claim.claim_id}
                    for claim in coordinated
                ],
            },
        )

    def read_ticket(self, entry: CameraEntry) -> dict[str, str]:
        payload = self._post_json(
            "/api/internal/live-transcoder/read-ticket",
            {
                "tenantId": entry.tenant_id,
                "agentId": entry.agent_id,
                "cameraId": entry.camera_id,
                "sourcePath": entry.source_path,
                "targetPath": entry.target_path,
            },
        )
        data = payload.get("data", {})
        if not isinstance(data, dict):
            raise RuntimeError("invalid read-ticket response")
        token = str(data.get("token", "")).strip()
        path = normalize_path(str(data.get("path", "")))
        if not token or not path:
            raise RuntimeError("read-ticket response missing token or path")
        return {
            "token": token,
            "path": path,
            "expiresAt": str(data.get("expiresAt", "")).strip(),
            "expiresInSec": str(data.get("expiresInSec", "")).strip(),
        }

    def _post_json(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(
            f"{self._base}{path}",
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={
                "content-type": "application/json",
                "x-internal-token": self._token,
            },
        )
        try:
            with urllib.request.urlopen(
                request,
                timeout=self._timeout,
                context=self._ssl_context,
            ) as response:
                body = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(
                f"{path} rejected with HTTP {exc.code}: {body or exc.reason}"
            ) from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"{path} unavailable: {exc.reason}") from exc
        except TimeoutError as exc:
            raise RuntimeError(f"{path} unavailable: timed out") from exc

        if not body:
            return {}
        try:
            return json.loads(body)
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"{path} returned invalid JSON") from exc

    def _build_ssl_context(self, ca_cert_path: str) -> ssl.SSLContext:
        if ca_cert_path and Path(ca_cert_path).exists():
            return ssl.create_default_context(cafile=ca_cert_path)
        return ssl.create_default_context()


def load_manifest(manifest_path: Path) -> dict[str, CameraEntry]:
    if not manifest_path.exists():
        return {}
    try:
        payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        log_event("live_transcoder_manifest_error", error=str(exc), path=str(manifest_path))
        return {}
    if not isinstance(payload, list):
        return {}

    entries: dict[str, CameraEntry] = {}
    for item in payload:
        if not isinstance(item, dict):
            continue
        tenant_id = str(item.get("tenantId", "")).strip()
        agent_id = str(item.get("agentId", "")).strip()
        camera_id = str(item.get("cameraId", "")).strip()
        source_path = normalize_path(str(item.get("sourcePath", "")))
        target_path = normalize_path(str(item.get("targetPath", "")))
        if not tenant_id or not agent_id or not camera_id or not source_path or not target_path:
            continue
        if not tenant_scoped_transcode_route(
            tenant_id, agent_id, camera_id, source_path, target_path
        ):
            continue
        if not supported_transcode_route(source_path, target_path):
            continue
        entries[source_path] = CameraEntry(
            tenant_id=tenant_id,
            agent_id=agent_id,
            camera_id=camera_id,
            source_path=source_path,
            target_path=target_path,
        )
    return entries


def tenant_scoped_transcode_route(
    tenant_id: str,
    agent_id: str,
    camera_id: str,
    source_path: str,
    target_path: str,
) -> bool:
    base_path = f"tenants/{tenant_id}/agents/{agent_id}/{camera_id}"
    return (
        source_path in {f"{base_path}/hd_source", f"{base_path}/sd"}
        and target_path in {f"{base_path}/hd_hevc", f"{base_path}/sd_h264"}
    )


def supported_transcode_route(source_path: str, target_path: str) -> bool:
    return (
        source_path.endswith("/hd_source")
        and target_path.endswith("/hd_hevc")
    ) or (source_path.endswith("/sd") and target_path.endswith("/sd_h264"))


def probe_source(settings: Settings, source_url: str) -> dict[str, str]:
    command = [
        settings.ffprobe_bin,
        "-v",
        "error",
        "-rtsp_transport",
        "tcp",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,pix_fmt",
        "-of",
        "json",
        source_url,
    ]
    completed = subprocess.run(
        command,
        capture_output=True,
        text=True,
        timeout=settings.probe_timeout_sec,
        check=True,
    )
    payload = json.loads(completed.stdout or "{}")
    stream = (payload.get("streams") or [{}])[0]
    if not isinstance(stream, dict):
        stream = {}
    return {
        "codec_name": str(stream.get("codec_name", "")).strip(),
        "pix_fmt": str(stream.get("pix_fmt", "")).strip(),
    }


def probe_source_with_retry(settings: Settings, source_url: str) -> dict[str, str]:
    last_error: Exception | None = None
    for attempt in range(1, settings.probe_retry_attempts + 1):
        try:
            return probe_source(settings, source_url)
        except (
            subprocess.SubprocessError,
            OSError,
            json.JSONDecodeError,
        ) as exc:
            last_error = exc
            if attempt >= settings.probe_retry_attempts:
                break
            time.sleep(settings.probe_retry_interval_sec)
    if last_error is not None:
        raise last_error
    raise RuntimeError("source probe failed")


def build_ffmpeg_command(
    settings: Settings,
    source_url: str,
    publish_url: str,
    transcode: bool,
    target_path: str = "",
) -> list[str]:
    command = [
        settings.ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        settings.ffmpeg_log_level,
        "-nostdin",
        "-fflags",
        "+discardcorrupt",
        "-err_detect",
        "ignore_err",
        "-max_error_rate",
        "1.0",
        "-rtsp_transport",
        "tcp",
        "-i",
        source_url,
        "-map",
        "0:v:0",
        "-an",
    ]
    if transcode:
        video_filters = []
        if settings.video_filter:
            video_filters.append(settings.video_filter)
        if target_path.endswith("/sd_h264"):
            if settings.sd_h264_target_fps > 0:
                video_filters.append(f"fps={settings.sd_h264_target_fps}")
            if settings.sd_h264_max_width > 0:
                video_filters.append(
                    f"scale=w='min(iw,{settings.sd_h264_max_width})':h=-2"
                )
        if video_filters:
            command.extend(["-vf", ",".join(video_filters)])
        command.extend(
            [
                "-c:v",
                "libx264",
                "-threads",
                str(settings.transcode_threads),
                "-preset",
                settings.transcode_preset,
                "-tune",
                "zerolatency",
                "-pix_fmt",
                "yuv420p",
                "-profile:v",
                "baseline",
                "-level",
                "4.1",
                "-bf",
                "0",
                "-g",
                str(settings.gop_frames),
                "-keyint_min",
                str(settings.gop_frames),
                "-sc_threshold",
                "0",
                "-crf",
                str(settings.transcode_crf),
                "-maxrate",
                f"{settings.transcode_maxrate_kbps}k",
                "-bufsize",
                f"{settings.transcode_bufsize_kbps}k",
                "-x264-params",
                "rc-lookahead=0:sync-lookahead=0:scenecut=0:repeat-headers=1",
            ]
        )
    else:
        command.extend(["-c:v", "copy"])
    command.extend(
        [
            "-f",
            "rtsp",
            "-rtsp_transport",
            "tcp",
            publish_url,
        ]
    )
    return command


class WorkerState:
    def __init__(self, entry: CameraEntry) -> None:
        self.entry = entry
        self.process: subprocess.Popen[bytes] | None = None
        self.current_transcode: bool | None = None
        self.next_retry_at = 0.0
        self.ready_since: float | None = None
        self.missing_since: float | None = None
        self.source_missing_logged = False
        self.stderr_tail: deque[str] = deque()
        self.stderr_thread: Thread | None = None
        self.exit_times: deque[float] = deque()
        self.circuit_open_until = 0.0
        self.claim_id: str | None = None
        self.claim_fence: int | None = None

    def running(self) -> bool:
        return self.process is not None and self.process.poll() is None

    def circuit_open(self, now: float) -> bool:
        return now < self.circuit_open_until

    def _reset_process_state(self) -> None:
        self.process = None
        self.current_transcode = None
        self.claim_id = None
        self.claim_fence = None
        self.stderr_thread = None

    def _start_stderr_reader(self, settings: Settings) -> None:
        if self.process is None or self.process.stderr is None:
            return

        def consume() -> None:
            try:
                for raw_line in iter(self.process.stderr.readline, b""):
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    self.stderr_tail.append(sanitize_log_line(line))
                    while len(self.stderr_tail) > settings.stderr_tail_lines:
                        self.stderr_tail.popleft()
            finally:
                try:
                    self.process.stderr.close()
                except OSError:
                    pass

        self.stderr_thread = Thread(target=consume, daemon=True)
        self.stderr_thread.start()

    def reap(self, settings: Settings, now: float) -> None:
        if self.process is None:
            return
        returncode = self.process.poll()
        if returncode is None:
            return
        if self.stderr_thread is not None:
            self.stderr_thread.join(timeout=0.2)
        stderr_tail = list(self.stderr_tail)
        self._reset_process_state()
        exit_reason = "source_not_ready" if self.missing_since is not None else "process_exit"
        expected = returncode == 0 and exit_reason == "source_not_ready"
        self.next_retry_at = now + settings.retry_backoff_sec
        if not expected:
            while self.exit_times and now - self.exit_times[0] > settings.restart_budget_window_sec:
                self.exit_times.popleft()
            self.exit_times.append(now)
            if len(self.exit_times) >= settings.restart_budget_count:
                self.circuit_open_until = now + settings.circuit_breaker_sec
                self.next_retry_at = max(self.next_retry_at, self.circuit_open_until)
                log_event(
                    "live_transcoder_circuit_open",
                    agentId=self.entry.agent_id,
                    cameraId=self.entry.camera_id,
                    sourcePath=self.entry.source_path,
                    targetPath=self.entry.target_path,
                    exitCount=len(self.exit_times),
                    openUntil=self.circuit_open_until,
                )
        log_event(
            "live_transcoder_worker_exit",
            agentId=self.entry.agent_id,
            cameraId=self.entry.camera_id,
            sourcePath=self.entry.source_path,
            targetPath=self.entry.target_path,
            returnCode=returncode,
            exitReason=exit_reason,
            expected=expected,
            suspectedResourcePressure=returncode == -9,
            stderrTail=stderr_tail,
            retryAt=self.next_retry_at,
        )

    def stop(self, reason: str) -> None:
        if self.process is None:
            return
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.stderr_thread is not None:
            self.stderr_thread.join(timeout=0.2)
        stderr_tail = list(self.stderr_tail)
        self._reset_process_state()
        self.ready_since = None
        self.missing_since = None
        self.source_missing_logged = False
        log_event(
            "live_transcoder_worker_stop",
            agentId=self.entry.agent_id,
            cameraId=self.entry.camera_id,
            sourcePath=self.entry.source_path,
            targetPath=self.entry.target_path,
            reason=reason,
            stderrTail=stderr_tail,
        )

    def ensure_started(
        self,
        settings: Settings,
        api: ApiClient,
        now: float,
        claim: TargetClaim | None = None,
        source_tracks: list[str] | None = None,
        active_transcode_worker_count: int = 0,
        active_passthrough_worker_count: int = 0,
    ) -> None:
        if self.running() or now < self.next_retry_at or self.circuit_open(now):
            return

        try:
            read_ticket = api.read_ticket(self.entry)
            source_url = build_read_url(
                settings.source_rtsp_base, read_ticket["path"], read_ticket["token"]
            )
            track_decision = transcode_decision_from_tracks(source_tracks)
            if track_decision is None:
                probe = probe_source_with_retry(settings, source_url)
                transcode = not is_browser_safe_h264(probe)
            else:
                transcode, probe = track_decision
            max_transcode_workers = (
                settings.sd_h264_max_active_transcodes
                if self.entry.target_path.endswith("/sd_h264")
                else settings.max_workers
            )
            if transcode and active_transcode_worker_count >= max_transcode_workers:
                self.next_retry_at = now + settings.retry_backoff_sec
                log_event(
                    "live_transcoder_worker_start_deferred",
                    agentId=self.entry.agent_id,
                    cameraId=self.entry.camera_id,
                    sourcePath=self.entry.source_path,
                    targetPath=self.entry.target_path,
                    reason="transcode_capacity",
                    codecName=probe.get("codec_name", ""),
                    pixFmt=probe.get("pix_fmt", ""),
                    transcode=True,
                    activeTranscodeWorkerCount=active_transcode_worker_count,
                    activePassthroughWorkerCount=active_passthrough_worker_count,
                    maxTranscodeWorkers=max_transcode_workers,
                    retryAt=self.next_retry_at,
                )
                return
            ticket = api.publish_ticket(self.entry, claim)
            publish_url = build_publish_url(
                settings.publish_rtsp_base, ticket["path"], ticket["token"]
            )
            command = build_ffmpeg_command(
                settings,
                source_url,
                publish_url,
                transcode,
                self.entry.target_path,
            )
            self.stderr_tail = deque()
            self.process = subprocess.Popen(
                command,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            self.current_transcode = transcode
            self.claim_id = claim.claim_id if claim and claim.fence > 0 else None
            self.claim_fence = claim.fence if claim and claim.fence > 0 else None
            self._start_stderr_reader(settings)
            self.ready_since = now
            self.missing_since = None
            self.source_missing_logged = False
            self.next_retry_at = 0.0
            log_event(
                "live_transcoder_worker_start",
                agentId=self.entry.agent_id,
                cameraId=self.entry.camera_id,
                sourcePath=self.entry.source_path,
                targetPath=self.entry.target_path,
                codecName=probe.get("codec_name", ""),
                pixFmt=probe.get("pix_fmt", ""),
                transcode=transcode,
                transcodePreset=settings.transcode_preset,
                transcodeThreads=settings.transcode_threads,
                transcodeCrf=settings.transcode_crf,
                transcodeMaxrateKbps=settings.transcode_maxrate_kbps,
                pid=self.process.pid,
                sourceReadExpiresAt=read_ticket.get("expiresAt", ""),
                expiresAt=ticket.get("expiresAt", ""),
                ownershipMode="coordinated" if claim and claim.fence > 0 else "legacy",
                ownershipFence=claim.fence if claim and claim.fence > 0 else 0,
            )
        except (RuntimeError, subprocess.SubprocessError, OSError, json.JSONDecodeError) as exc:
            self.next_retry_at = now + settings.retry_backoff_sec
            log_event(
                "live_transcoder_worker_start_failed",
                agentId=self.entry.agent_id,
                cameraId=self.entry.camera_id,
                sourcePath=self.entry.source_path,
                targetPath=self.entry.target_path,
                error=str(exc),
                retryAt=self.next_retry_at,
            )


def running_worker_count(workers: dict[str, WorkerState]) -> int:
    return sum(1 for worker in workers.values() if worker.running())


def running_transcode_worker_count(workers: dict[str, WorkerState]) -> int:
    return sum(
        1
        for worker in workers.values()
        if worker.running() and worker.current_transcode is True
    )


def running_passthrough_worker_count(workers: dict[str, WorkerState]) -> int:
    return sum(
        1
        for worker in workers.values()
        if worker.running() and worker.current_transcode is False
    )


def should_start_worker(
    source_path: str,
    worker: WorkerState,
    source_state: SourceState,
    settings: Settings,
    active_worker_count: int,
    now: float,
) -> bool:
    if source_state.control_unavailable:
        return False
    if source_path not in source_state.demand_paths:
        return False
    if source_path not in source_state.ready_paths:
        return False
    if (
        source_state.ownership_mode == "coordinated"
        and source_path not in source_state.owned_paths
    ):
        return False
    if worker.circuit_open(now):
        return False
    if worker.running():
        return True
    return worker.ready_since is not None and (
        now - worker.ready_since >= settings.source_ready_debounce_sec
    )


def run() -> None:
    settings = Settings.load()
    if not settings.internal_token:
        raise RuntimeError("INTERNAL_SERVICE_TOKEN is required")

    api = ApiClient(settings)
    workers: dict[str, WorkerState] = {}
    current_claims: dict[str, TargetClaim] = {}
    claim_lease_deadline_ms = 0
    last_manifest_fingerprint = ""
    stop_requested = False

    def handle_signal(_signum: int, _frame: Any) -> None:
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    while not stop_requested:
        manifest = load_manifest(settings.manifest_path)
        manifest_fingerprint = json.dumps(
            sorted((key, value.target_path) for key, value in manifest.items()),
            separators=(",", ":"),
        )
        if manifest_fingerprint != last_manifest_fingerprint:
            log_event(
                "live_transcoder_manifest_loaded",
                cameras=len(manifest),
                manifestPath=str(settings.manifest_path),
            )
            last_manifest_fingerprint = manifest_fingerprint

        now = time.monotonic()
        for worker in list(workers.values()):
            worker.reap(settings, now)

        for source_path in list(workers.keys()):
            if source_path not in manifest:
                workers[source_path].stop("manifest_removed")
                del workers[source_path]

        source_state = SourceState(ready_paths=set(), demand_paths=set(), tracks_by_path={})
        if manifest:
            try:
                claim_ineligible_paths = {
                    source_path
                    for source_path, worker in workers.items()
                    if worker.circuit_open(now)
                }
                source_state = api.source_state(
                    list(manifest.values()),
                    current_claims,
                    claim_ineligible_paths,
                )
                current_claims = source_state.claims_by_source
                claim_lease_deadline_ms = min(
                    (claim.expires_at_ms for claim in current_claims.values()),
                    default=int(time.time() * 1000) + settings.ownership_ttl_ms,
                )
            except RuntimeError as exc:
                log_event("live_transcoder_ready_sources_failed", error=str(exc))
                source_state = SourceState(
                    ready_paths=set(),
                    demand_paths=set(),
                    tracks_by_path={},
                    claims_by_source=current_claims,
                    ownership_mode="coordinated" if current_claims else "legacy",
                    control_unavailable=True,
                )

        if (
            source_state.control_unavailable
            and current_claims
            and int(time.time() * 1000) >= claim_lease_deadline_ms
        ):
            for worker in workers.values():
                if worker.running():
                    worker.stop("ownership_lease_expired")
            current_claims = {}
            log_event("live_transcoder_ownership_lease_expired")

        for source_path, entry in manifest.items():
            worker = workers.setdefault(source_path, WorkerState(entry))
            claim = current_claims.get(source_path)
            if source_state.ownership_mode == "coordinated":
                if claim is None:
                    if worker.running():
                        worker.stop("ownership_lost")
                    worker.ready_since = None
                    worker.missing_since = None
                    worker.source_missing_logged = False
                    continue
                if (
                    worker.running()
                    and (
                        worker.claim_id != claim.claim_id
                        or worker.claim_fence != claim.fence
                    )
                ):
                    worker.stop("ownership_changed")
            if source_path not in source_state.demand_paths:
                if worker.running():
                    worker.stop("demand_removed")
                worker.ready_since = None
                worker.missing_since = None
                worker.source_missing_logged = False
                continue

            if source_path in source_state.ready_paths:
                worker.missing_since = None
                worker.source_missing_logged = False
                if worker.ready_since is None:
                    worker.ready_since = now
                active_count = running_worker_count(workers)
                if should_start_worker(
                    source_path,
                    worker,
                    source_state,
                    settings,
                    active_count,
                    now,
                ):
                    worker.ensure_started(
                        settings,
                        api,
                        now,
                        claim=claim,
                        source_tracks=source_state.tracks_by_path.get(source_path),
                        active_transcode_worker_count=running_transcode_worker_count(workers),
                        active_passthrough_worker_count=running_passthrough_worker_count(workers),
                    )
                continue

            worker.ready_since = None
            if worker.running():
                if worker.missing_since is None:
                    worker.missing_since = now
                elif (
                    not worker.source_missing_logged
                    and now - worker.missing_since
                    >= settings.source_missing_confirm_sec
                ):
                    worker.source_missing_logged = True
                    log_event(
                        "live_transcoder_source_missing",
                        agentId=entry.agent_id,
                        cameraId=entry.camera_id,
                        sourcePath=entry.source_path,
                    )
                elif now - worker.missing_since >= settings.source_absence_grace_sec:
                    worker.stop("source_not_ready")
            else:
                worker.missing_since = None
                worker.source_missing_logged = False

        time.sleep(settings.poll_ms / 1000.0)

    for worker in list(workers.values()):
        worker.stop("shutdown")
    try:
        api.release_claims(current_claims)
    except RuntimeError as exc:
        log_event("live_transcoder_claim_release_failed", error=str(exc))


if __name__ == "__main__":
    run()
