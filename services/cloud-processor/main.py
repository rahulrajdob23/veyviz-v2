import ctypes
import gc
import json
import os
import re
import ssl
import threading
import time
import urllib.parse
import urllib.request
import urllib.error
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from io import BytesIO
from typing import Any, Dict, Optional

import av
import paho.mqtt.client as mqtt
from paho.mqtt.packettypes import PacketTypes
from PIL import Image

_MALLOC_TRIM = None
_MALLOC_TRIM_LOADED = False
FALLBACK_DEMAND_TOPIC = "tenants/+/agents/+/cameras/+/sd/fallback-demand"
FALLBACK_DEMAND_TOPIC_RE = re.compile(
    r"^tenants/(?P<tenant_id>[^/]+)/agents/(?P<agent_id>[^/]+)/cameras/(?P<camera_id>[^/]+)/sd/fallback-demand$"
)
MAX_FALLBACK_TARGET_FPS = 5.0


def getenv_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def getenv_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def getenv_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def expand_template(value: str, vars_map: Dict[str, str]) -> str:
    try:
        return value.format(**vars_map)
    except Exception:
        return value


def trim_native_memory() -> None:
    global _MALLOC_TRIM, _MALLOC_TRIM_LOADED
    gc.collect()
    if os.name != "posix":
        return
    if not _MALLOC_TRIM_LOADED:
        _MALLOC_TRIM_LOADED = True
        try:
            _MALLOC_TRIM = ctypes.CDLL("libc.so.6").malloc_trim
        except Exception:
            _MALLOC_TRIM = None
    if _MALLOC_TRIM:
        try:
            _MALLOC_TRIM(0)
        except Exception:
            pass


def configure_av_logging() -> None:
    av_logging = getattr(av, "logging", None)
    if not av_logging or not hasattr(av_logging, "set_level"):
        return
    level = getattr(av_logging, "PANIC", None)
    if level is None:
        level = getattr(av_logging, "FATAL", None)
    if level is None:
        level = getattr(av_logging, "ERROR", None)
    if level is not None:
        av_logging.set_level(level)


def sanitize_log_line(value: str) -> str:
    value = re.sub(r"(rtsp://)[^\s/@]+@", r"\1[REDACTED-CREDENTIALS]", value)
    value = re.sub(
        r"(?i)((?:['\"]?authorization['\"]?\s*[:=]\s*['\"]?|authorization\s*:\s*)bearer\s+)[^'\"\s,}&]+(['\"]?)",
        r"\1[REDACTED]\2",
        value,
    )
    value = re.sub(
        r"(?i)(bearer\s+)[A-Za-z0-9._~+/-]+=*",
        r"\1[REDACTED]",
        value,
    )
    value = re.sub(
        r"(?i)(['\"]?authorization['\"]?\s*[:=]\s*['\"]?)(?!bearer\b)[^'\"\s,}&]+(['\"]?)",
        r"\1[REDACTED]\2",
        value,
    )
    value = re.sub(
        r"(?i)(['\"]?(?:token|jwt|password|client_secret)['\"]?\s*[:=]\s*['\"]?)[^'\"\s,}&]+(['\"]?)",
        r"\1[REDACTED]\2",
        value,
    )
    return value


def load_camera_items(raw: str, settings: "Settings") -> Optional[list["CameraConfig"]]:
    try:
        parsed = json.loads(raw)
    except Exception:
        return None
    if not isinstance(parsed, list):
        return None

    items = []
    for entry in parsed:
        if not isinstance(entry, dict):
            continue
        agent_id = str(entry.get("agentId", "")).strip()
        camera_id = str(entry.get("cameraId", "")).strip()
        tenant_id = str(entry.get("tenantId") or entry.get("tenant_id") or "").strip()
        if not tenant_id or not agent_id or not camera_id:
            continue
        vars_map = {"tenantId": tenant_id, "agentId": agent_id, "cameraId": camera_id}
        sd_path = str(
            entry.get("sdPath")
            or expand_template(settings.sd_path_template, vars_map)
        ).lstrip("/")
        items.append(
            CameraConfig(
                agent_id=agent_id,
                camera_id=camera_id,
                sd_path=sd_path,
                tenant_id=tenant_id,
            )
        )
    return items


@dataclass
class CameraConfig:
    agent_id: str
    camera_id: str
    sd_path: str
    tenant_id: str

    def __post_init__(self):
        self.tenant_id = self.tenant_id.strip()
        if not self.tenant_id:
            raise ValueError("tenant_id is required")


@dataclass
class FallbackDemand:
    tenant_id: str
    agent_id: str
    camera_id: str
    active_fallback_clients: int
    priority: int
    target_fps: float
    expires_at: float

    def is_active(self, now: float) -> bool:
        return self.active_fallback_clients > 0 and self.expires_at > now


class FallbackDemandRegistry:
    def __init__(self, settings: "Settings") -> None:
        self.settings = settings
        self._demands: dict[tuple[str, str, str], FallbackDemand] = {}
        self._lock = threading.Lock()

    def update(self, demand: FallbackDemand, now: Optional[float] = None) -> None:
        now = time.time() if now is None else now
        key = (demand.tenant_id, demand.agent_id, demand.camera_id)
        with self._lock:
            if demand.is_active(now):
                self._demands[key] = demand
            else:
                self._demands.pop(key, None)
            self._prune_locked(now)

    def handle_mqtt_message(self, _client, _userdata, msg, now: Optional[float] = None) -> None:
        now = time.time() if now is None else now
        demand = self._demand_from_message(msg, now)
        if demand:
            self.update(demand, now=now)

    def demand_for_camera(
        self,
        cam: CameraConfig,
        now: Optional[float] = None,
    ) -> Optional[FallbackDemand]:
        now = time.time() if now is None else now
        key = (cam.tenant_id, cam.agent_id, cam.camera_id)
        active = self.active_snapshot(now)
        for demand in active:
            if (demand.tenant_id, demand.agent_id, demand.camera_id) == key:
                return demand
        return None

    def active_snapshot(self, now: Optional[float] = None) -> list[FallbackDemand]:
        now = time.time() if now is None else now
        with self._lock:
            self._prune_locked(now)
            active = [item for item in self._demands.values() if item.is_active(now)]
        active.sort(
            key=lambda item: (
                -item.priority,
                -item.active_fallback_clients,
                item.expires_at,
                item.tenant_id,
                item.agent_id,
                item.camera_id,
            )
        )
        max_active = max(0, int(getattr(self.settings, "max_active_fallback_cameras", 6)))
        return active[:max_active]

    def active_count(self, now: Optional[float] = None) -> int:
        return len(self.active_snapshot(now))

    def has_unexpired_demand_for_camera(
        self,
        cam: CameraConfig,
        now: Optional[float] = None,
    ) -> bool:
        now = time.time() if now is None else now
        key = (cam.tenant_id, cam.agent_id, cam.camera_id)
        with self._lock:
            demand = self._demands.get(key)
            if not demand:
                return False
            if not demand.is_active(now):
                self._demands.pop(key, None)
                return False
            return True

    def capacity_payload(self, scheduler: "DecodeScheduler", now: Optional[float] = None) -> dict[str, Any]:
        now = time.time() if now is None else now
        active_decoder_count = scheduler.active_count()
        max_decoder_workers = scheduler.max_workers
        active_fallback_cameras = self.active_count(now)
        max_active_fallback_cameras = max(
            0,
            int(getattr(self.settings, "max_active_fallback_cameras", 6)),
        )
        status = (
            "capacity_wait"
            if active_decoder_count >= max_decoder_workers
            or (
                max_active_fallback_cameras > 0
                and active_fallback_cameras >= max_active_fallback_cameras
            )
            else "available"
        )
        return {
            "activeDecoderCount": active_decoder_count,
            "maxDecoderWorkers": max_decoder_workers,
            "activeFallbackCameras": active_fallback_cameras,
            "maxActiveFallbackCameras": max_active_fallback_cameras,
            "status": status,
        }

    def _prune_locked(self, now: float) -> None:
        expired = [key for key, demand in self._demands.items() if not demand.is_active(now)]
        for key in expired:
            self._demands.pop(key, None)

    def _demand_from_message(self, msg, now: float) -> Optional[FallbackDemand]:
        topic = str(getattr(msg, "topic", ""))
        match = FALLBACK_DEMAND_TOPIC_RE.match(topic)
        if not match:
            return None
        try:
            raw_payload = getattr(msg, "payload", b"{}")
            if isinstance(raw_payload, bytes):
                raw_payload = raw_payload.decode("utf-8")
            parsed = json.loads(raw_payload)
        except Exception as exc:
            print(sanitize_log_line(f"[demand] invalid payload topic={topic}: {exc}"))
            return None
        if not isinstance(parsed, dict):
            return None
        props = dict(getattr(getattr(msg, "properties", None), "UserProperty", []) or [])
        topic_tenant_id = match.group("tenant_id").strip()
        metadata_tenant_id = str(
            parsed.get("tenantId")
            or parsed.get("tenant_id")
            or props.get("tenantId")
            or ""
        ).strip()
        if metadata_tenant_id and metadata_tenant_id != topic_tenant_id:
            print(
                sanitize_log_line(
                    "[demand] tenant mismatch "
                    f"topicTenantId={topic_tenant_id} metadataTenantId={metadata_tenant_id}"
                )
            )
            return None
        tenant_id = topic_tenant_id
        agent_id = match.group("agent_id")
        camera_id = match.group("camera_id")
        active_clients = _safe_int(parsed.get("activeFallbackClients"), 0)
        priority = _priority_rank(parsed.get("priority"), 0)
        target_fps = _safe_float(
            parsed.get("targetFps") or parsed.get("target_fps"),
            getattr(self.settings, "visible_fallback_fps", 1.0),
        )
        if target_fps <= 0:
            target_fps = getattr(self.settings, "visible_fallback_fps", 1.0)
        target_fps = max(0.1, min(float(target_fps), MAX_FALLBACK_TARGET_FPS))
        max_expires_at = now + max(
            5.0,
            float(getattr(self.settings, "camera_idle_close_sec", 20.0)) * 3.0,
        )
        expires_at = min(
            _parse_expires_at(
                parsed.get("expiresAt") or parsed.get("expires_at"),
                now + max(1.0, getattr(self.settings, "camera_idle_close_sec", 20.0)),
            ),
            max_expires_at,
        )
        if not tenant_id:
            return None
        return FallbackDemand(
            tenant_id=tenant_id,
            agent_id=agent_id,
            camera_id=camera_id,
            active_fallback_clients=max(0, active_clients),
            priority=priority,
            target_fps=float(target_fps),
            expires_at=expires_at,
        )


def _safe_int(value: Any, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _safe_float(value: Any, default: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _priority_rank(value: Any, default: int) -> int:
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"focused", "fullscreen"}:
            return 30
        if normalized in {
            "visible",
            "dashboard",
            "drawing",
            "inventory",
            "lnpr",
        }:
            return 20
        if normalized in {"thumbnail"}:
            return 10
        if normalized in {"background", "snapshot"}:
            return 0
    return _safe_int(value, default)


def _parse_expires_at(value: Any, default: float) -> float:
    if value is None or value == "":
        return default
    numeric = _safe_float(value, -1.0)
    if numeric >= 0:
        if numeric > 10_000_000_000:
            return numeric / 1000.0
        return numeric
    if isinstance(value, str):
        try:
            normalized = value.replace("Z", "+00:00")
            return datetime.fromisoformat(normalized).astimezone(timezone.utc).timestamp()
        except ValueError:
            return default
    return default


@dataclass
class Settings:
    mqtt_uri: str
    mqtt_username: Optional[str]
    mqtt_password: Optional[str]
    mqtt_tls_enabled: bool
    mqtt_tls_ca_cert_file: Optional[str]
    mqtt_tls_client_cert_file: Optional[str]
    mqtt_tls_client_key_file: Optional[str]
    mqtt_tls_insecure_skip_verify: bool
    rtsp_transport: str
    rtsp_base: str
    sd_path_template: str
    state_topic_template: str
    sd_frame_topic_template: str
    sd_jpeg_fps: float
    sd_jpeg_quality: int
    sd_max_w: int
    sd_max_h: int
    state_interval_sec: float
    retry_backoff: float
    ai_endpoint: Optional[str]
    ai_timeout_ms: int
    ai_bearer_token: Optional[str]
    ai_fps: float
    producer_principal: str
    origin_device_id: Optional[str]
    tenant_id: str
    max_decoder_workers: int
    rtsp_open_timeout_sec: float
    capture_timeout_sec: float
    rtsp_max_backoff_sec: float
    camera_count: int
    visible_fallback_fps: float
    max_active_fallback_cameras: int
    background_refresh_enabled: bool
    camera_idle_close_sec: float
    offline_backoff_min_sec: float
    offline_backoff_max_sec: float
    cache_max_age_sec: float
    persistent_fallback_enabled: bool
    read_ticket_api_base: str = ""
    read_ticket_token_file: str = ""
    read_ticket_ca_file: str = ""


def load_settings() -> Settings:
    return Settings(
        mqtt_uri=os.getenv("MQTT_URL", "mqtt://localhost:1883"),
        mqtt_username=os.getenv("MQTT_USERNAME") or os.getenv("MQTT_USER"),
        mqtt_password=os.getenv("MQTT_PASSWORD") or os.getenv("MQTT_PASS"),
        mqtt_tls_enabled=(
            os.getenv("MQTT_TLS_ENABLED", "false").strip().lower()
            in {"1", "true", "yes", "on"}
        ),
        mqtt_tls_ca_cert_file=os.getenv("MQTT_TLS_CA_CERT_FILE") or None,
        mqtt_tls_client_cert_file=os.getenv("MQTT_TLS_CLIENT_CERT_FILE") or None,
        mqtt_tls_client_key_file=os.getenv("MQTT_TLS_CLIENT_KEY_FILE") or None,
        mqtt_tls_insecure_skip_verify=(
            os.getenv("MQTT_TLS_INSECURE_SKIP_VERIFY", "false").strip().lower()
            in {"1", "true", "yes", "on"}
        ),
        rtsp_transport=os.getenv("RTSP_TRANSPORT", "tcp"),
        rtsp_base=os.getenv("MEDIA_MTX_RTSP_BASE", "rtsp://mediamtx:8554").rstrip("/"),
        sd_path_template=os.getenv(
            "PROCESSOR_SD_RTSP_PATH_TEMPLATE",
            "tenants/{tenantId}/agents/{agentId}/{cameraId}/sd",
        ),
        state_topic_template=os.getenv(
            "PROCESSOR_STATE_TOPIC_TEMPLATE",
            "tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/proc/state",
        ),
        sd_frame_topic_template=os.getenv(
            "PROCESSOR_SD_FRAME_TOPIC_TEMPLATE",
            "tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/sd/frame",
        ),
        sd_jpeg_fps=getenv_float("PROCESSOR_SD_JPEG_FPS", 1.0),
        sd_jpeg_quality=getenv_int("PROCESSOR_SD_JPEG_QUALITY", 80),
        sd_max_w=getenv_int("PROCESSOR_SD_MAX_WIDTH", 426),
        sd_max_h=getenv_int("PROCESSOR_SD_MAX_HEIGHT", 240),
        state_interval_sec=getenv_float("PROCESSOR_STATE_INTERVAL_SEC", 5.0),
        retry_backoff=getenv_float("PROCESSOR_RTSP_RETRY_BACKOFF", 3.0),
        ai_endpoint=os.getenv("PROCESSOR_AI_ENDPOINT"),
        ai_timeout_ms=getenv_int("PROCESSOR_AI_TIMEOUT_MS", 2000),
        ai_bearer_token=os.getenv("PROCESSOR_AI_BEARER_TOKEN"),
        ai_fps=getenv_float("PROCESSOR_AI_FPS", 1.0),
        producer_principal=os.getenv("PROCESSOR_PRODUCER_PRINCIPAL")
        or os.getenv("MQTT_USERNAME")
        or "veyviz-processor",
        origin_device_id=os.getenv("PROCESSOR_ORIGIN_DEVICE_ID") or None,
        tenant_id=(
            os.getenv("PROCESSOR_TENANT_ID")
            or os.getenv("TENANT_ID")
            or ""
        ).strip(),
        max_decoder_workers=max(1, getenv_int("PROCESSOR_MAX_DECODER_WORKERS", 2)),
        rtsp_open_timeout_sec=max(
            0.5,
            getenv_float("PROCESSOR_RTSP_OPEN_TIMEOUT_SEC", 5.0),
        ),
        capture_timeout_sec=max(
            1.0,
            getenv_float("PROCESSOR_CAPTURE_TIMEOUT_SEC", 10.0),
        ),
        rtsp_max_backoff_sec=max(
            1.0,
            getenv_float("PROCESSOR_RTSP_MAX_BACKOFF_SEC", 30.0),
        ),
        camera_count=1,
        visible_fallback_fps=max(
            0.1,
            getenv_float("PROCESSOR_VISIBLE_FALLBACK_FPS", 1.0),
        ),
        max_active_fallback_cameras=max(
            0,
            getenv_int("PROCESSOR_MAX_ACTIVE_FALLBACK_CAMERAS", 6),
        ),
        background_refresh_enabled=getenv_bool(
            "PROCESSOR_BACKGROUND_REFRESH_ENABLED",
            False,
        ),
        camera_idle_close_sec=max(
            1.0,
            getenv_float("PROCESSOR_CAMERA_IDLE_CLOSE_SEC", 20.0),
        ),
        offline_backoff_min_sec=max(
            1.0,
            getenv_float("PROCESSOR_OFFLINE_BACKOFF_MIN_SEC", 10.0),
        ),
        offline_backoff_max_sec=max(
            1.0,
            getenv_float("PROCESSOR_OFFLINE_BACKOFF_MAX_SEC", 120.0),
        ),
        cache_max_age_sec=max(
            0.0,
            getenv_float("PROCESSOR_CACHE_MAX_AGE_SEC", 10.0),
        ),
        persistent_fallback_enabled=getenv_bool(
            "PROCESSOR_PERSISTENT_FALLBACK_ENABLED",
            False,
        ),
        read_ticket_api_base=os.getenv("PROCESSOR_READ_TICKET_API_BASE", "").rstrip("/"),
        read_ticket_token_file=os.getenv("PROCESSOR_READ_TICKET_TOKEN_FILE", ""),
        read_ticket_ca_file=os.getenv("PROCESSOR_READ_TICKET_CA_FILE", ""),
    )


def load_cameras(settings: Settings) -> list[CameraConfig]:
    file_path = os.getenv("PROCESSOR_CAMERAS_FILE", "").strip()
    if file_path:
        try:
            with open(file_path, "r", encoding="utf-8") as fh:
                file_items = load_camera_items(fh.read(), settings)
            if file_items is not None:
                return file_items
        except OSError:
            pass

    raw = os.getenv("PROCESSOR_CAMERAS_JSON", "").strip()
    if raw:
        env_items = load_camera_items(raw, settings)
        if env_items:
            return env_items

    agent_id = os.getenv("AGENT_ID", "").strip()
    camera_id = os.getenv("CAMERA_ID", "").strip()
    if not agent_id or not camera_id:
        raise RuntimeError("PROCESSOR_CAMERAS_JSON or AGENT_ID/CAMERA_ID must be set")
    vars_map = {"tenantId": settings.tenant_id, "agentId": agent_id, "cameraId": camera_id}
    sd_path = expand_template(settings.sd_path_template, vars_map).lstrip("/")
    return [
        CameraConfig(
            agent_id=agent_id,
            camera_id=camera_id,
            sd_path=sd_path,
            tenant_id=settings.tenant_id,
        )
    ]


def mqtt_connect(
    settings: Settings,
    demand_registry: Optional[FallbackDemandRegistry] = None,
    max_attempts: Optional[int] = None,
    retry_delay_sec: Optional[float] = None,
) -> mqtt.Client:
    parsed = urllib.parse.urlparse(settings.mqtt_uri)
    host = parsed.hostname or settings.mqtt_uri
    scheme = (parsed.scheme or "mqtt").lower()
    port = parsed.port or (8883 if scheme == "mqtts" else 1883)
    client = mqtt.Client(protocol=mqtt.MQTTv5)
    if settings.mqtt_username:
        client.username_pw_set(settings.mqtt_username, settings.mqtt_password)
    if settings.mqtt_tls_enabled or scheme == "mqtts":
        cert_reqs = (
            ssl.CERT_NONE
            if settings.mqtt_tls_insecure_skip_verify
            else ssl.CERT_REQUIRED
        )
        client.tls_set(
            ca_certs=settings.mqtt_tls_ca_cert_file,
            certfile=settings.mqtt_tls_client_cert_file,
            keyfile=settings.mqtt_tls_client_key_file,
            cert_reqs=cert_reqs,
            # VerneMQ in this deployment is pinned to TLSv1.2.
            tls_version=ssl.PROTOCOL_TLSv1_2,
        )
        client.tls_insecure_set(settings.mqtt_tls_insecure_skip_verify)

    def _on_connect(_cli, _ud, _flags, rc, _props=None):
        print(f"[mqtt] connected to {host}:{port} rc={rc}")
        if demand_registry is not None and mqtt_connect_success(rc):
            result = _cli.subscribe(FALLBACK_DEMAND_TOPIC, qos=0)
            result_code = result[0] if isinstance(result, tuple) else result
            if result_code != mqtt.MQTT_ERR_SUCCESS:
                print(
                    f"[mqtt] fallback demand subscribe failed topic={FALLBACK_DEMAND_TOPIC} rc={result_code}"
                )
            else:
                print(f"[mqtt] subscribed to {FALLBACK_DEMAND_TOPIC}")

    def _on_disconnect(_cli, _ud, rc, _props=None):
        print(f"[mqtt] disconnected rc={rc}")

    client.on_connect = _on_connect
    client.on_disconnect = _on_disconnect
    if demand_registry is not None:
        client.message_callback_add(
            FALLBACK_DEMAND_TOPIC,
            demand_registry.handle_mqtt_message,
        )
    attempts = 0
    retry_delay = (
        retry_delay_sec
        if retry_delay_sec is not None
        else max(1.0, min(10.0, settings.retry_backoff))
    )
    while True:
        attempts += 1
        try:
            client.connect(host, port=port, keepalive=30)
            break
        except Exception as e:
            print(
                sanitize_log_line(
                    f"[mqtt] connect failed to {host}:{port} attempt={attempts}: {e}"
                )
            )
            if max_attempts is not None and attempts >= max_attempts:
                raise
            time.sleep(retry_delay)
    client.loop_start()
    return client


def mqtt_connect_success(rc: Any) -> bool:
    if rc == 0:
        return True
    value = getattr(rc, "value", None)
    if value == 0:
        return True
    get_name = getattr(rc, "getName", None)
    if callable(get_name):
        try:
            if str(get_name()).strip().lower() == "success":
                return True
        except Exception:
            pass
    return str(rc).strip().lower() in {"0", "success"}


def capture_interval_sec(
    settings: Settings,
    demand: Optional[FallbackDemand] = None,
) -> float:
    if demand is not None:
        fps = demand.target_fps or getattr(settings, "visible_fallback_fps", 1.0)
        if fps <= 0:
            return 10.0
        return 1.0 / max(0.1, fps)
    if settings.sd_jpeg_fps <= 0:
        return 10.0
    return 1.0 / max(0.1, settings.sd_jpeg_fps)


def initial_capture_offset_sec(camera_id: str, settings: Settings) -> float:
    interval = capture_interval_sec(settings)
    if interval <= 0:
        return 0.0
    seed = sum((idx + 1) * ord(ch) for idx, ch in enumerate(camera_id))
    return (seed % 1000) / 1000.0 * interval


def next_capture_delay_sec(
    settings: Settings,
    had_error: bool = False,
    error_streak: int = 0,
    demand: Optional[FallbackDemand] = None,
) -> float:
    interval = capture_interval_sec(settings, demand)
    if had_error:
        multiplier = 2 ** max(0, min(error_streak - 1, 6))
        if demand is not None:
            return max(
                interval,
                min(
                    settings.offline_backoff_max_sec,
                    settings.offline_backoff_min_sec * multiplier,
                ),
            )
        return max(
            interval,
            min(settings.rtsp_max_backoff_sec, settings.retry_backoff * multiplier),
        )
    return interval


def next_capture_at_after_attempt(
    completed_at: float,
    settings: Settings,
    had_error: bool = False,
    error_streak: int = 0,
    demand: Optional[FallbackDemand] = None,
) -> float:
    return completed_at + next_capture_delay_sec(
        settings,
        had_error=had_error,
        error_streak=error_streak,
        demand=demand,
    )


def next_capture_at_with_pending_demand(
    now: float,
    next_capture_at: float,
    last_pub_ts: float,
    settings: Settings,
    demand: Optional[FallbackDemand],
    error_streak: int = 0,
) -> float:
    if demand is None:
        return next_capture_at
    if error_streak > 0:
        return next_capture_at
    demand_ready_at = now
    if last_pub_ts > 0:
        demand_ready_at = max(now, last_pub_ts + capture_interval_sec(settings, demand))
    return min(next_capture_at, demand_ready_at)


def timeout_us(seconds: float) -> str:
    return str(int(max(0.1, seconds) * 1_000_000))


class DecodeScheduler:
    def __init__(self, max_workers: int) -> None:
        self.max_workers = max(1, int(max_workers))
        self._active = 0
        self._lock = threading.Lock()

    def acquire(self) -> bool:
        with self._lock:
            if self._active >= self.max_workers:
                return False
            self._active += 1
            return True

    def release(self) -> None:
        with self._lock:
            if self._active > 0:
                self._active -= 1

    def active_count(self) -> int:
        with self._lock:
            return self._active


def request_preview_read_ticket(settings: Settings, cam: CameraConfig) -> str:
    base = urllib.parse.urlsplit(settings.read_ticket_api_base)
    expected_path = f"tenants/{cam.tenant_id}/agents/{cam.agent_id}/{cam.camera_id}/sd"
    if (
        base.scheme != "https" or not base.hostname or base.username or base.password
        or base.query or base.fragment or cam.sd_path != expected_path
        or any(not value or any(char in value for char in "/+#")
               for value in [cam.tenant_id, cam.agent_id, cam.camera_id])
    ):
        raise RuntimeError("preview read-ticket configuration or camera scope invalid")
    try:
        with open(settings.read_ticket_token_file, encoding="utf-8") as handle:
            credential = handle.read().strip()
    except OSError:
        raise RuntimeError("preview read-ticket credential unavailable") from None
    if not credential:
        raise RuntimeError("preview read-ticket credential unavailable")
    request = urllib.request.Request(
        settings.read_ticket_api_base + "/api/internal/live-preview/read-ticket",
        data=json.dumps({
            "tenantId": cam.tenant_id, "agentId": cam.agent_id,
            "cameraId": cam.camera_id, "sourcePath": expected_path,
        }).encode("utf-8"),
        method="POST",
        headers={"content-type": "application/json", "x-internal-token": credential},
    )
    try:
        with urllib.request.urlopen(
            request, timeout=3,
            context=ssl.create_default_context(cafile=settings.read_ticket_ca_file or None),
        ) as response:
            data = json.loads(response.read(65537))
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"preview read-ticket denied HTTP {error.code}") from None
    except (urllib.error.URLError, OSError, ValueError):
        raise RuntimeError("preview read-ticket authority unavailable") from None
    data = data.get("data") if isinstance(data, dict) else None
    if not isinstance(data, dict):
        raise RuntimeError("invalid preview read-ticket response")
    try:
        expiry = datetime.fromisoformat(str(data.get("expiresAt", "")).replace("Z", "+00:00"))
        valid_expiry = expiry.tzinfo is not None and expiry.timestamp() > time.time() + 1
    except ValueError:
        valid_expiry = False
    token = data.get("token")
    if (
        data.get("path") != expected_path or data.get("variant") != "sd"
        or data.get("agentId") != cam.agent_id or data.get("cameraId") != cam.camera_id
        or not isinstance(token, str) or not token.strip() or not valid_expiry
    ):
        raise RuntimeError("preview read-ticket response scope or expiry invalid")
    return token.strip()


class CameraWorker:
    def __init__(
        self,
        settings: Settings,
        cam: CameraConfig,
        client: mqtt.Client,
        scheduler: DecodeScheduler,
        demand_registry: Optional[FallbackDemandRegistry] = None,
        autostart: bool = True,
    ):
        self.settings = settings
        self.cam = cam
        self.client = client
        self.scheduler = scheduler
        self.demand_registry = demand_registry
        self.stop_event = threading.Event()
        self.frame_times = deque(maxlen=120)
        self.last_frame_ts = 0.0
        self.last_pub_ts = 0.0
        self.last_ai_ts = 0.0
        self.latest_jpeg_bytes: Optional[bytes] = None
        self.latest_jpeg_ts = 0.0
        self.decoder_active = False
        self.decode_attempts = 0
        self.decode_skips = 0
        self.error_streak = 0
        self.errors = 0
        self.last_schedule_status = "idle"
        self.thread: Optional[threading.Thread] = None
        self.state_thread: Optional[threading.Thread] = None
        if autostart:
            self.thread = threading.Thread(target=self._run, daemon=True)
            self.state_thread = threading.Thread(target=self._publish_state_loop, daemon=True)
            self.thread.start()
            self.state_thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        if self.thread:
            self.thread.join(timeout=2)
        if self.state_thread:
            self.state_thread.join(timeout=2)

    def _rtsp_url(self) -> str:
        token = request_preview_read_ticket(self.settings, self.cam)
        return f"{self.settings.rtsp_base}/{self.cam.sd_path}?{urllib.parse.urlencode({'jwt': token})}"

    def _publish_state_loop(self) -> None:
        topic = expand_template(
            self.settings.state_topic_template,
            {
                "tenantId": self.cam.tenant_id,
                "agentId": self.cam.agent_id,
                "cameraId": self.cam.camera_id,
            },
        )
        while not self.stop_event.is_set():
            time.sleep(self.settings.state_interval_sec)
            payload = json.dumps(self.state_payload(time.time()))
            props = mqtt.Properties(PacketTypes.PUBLISH)
            user_props = [
                ("tenantId", self.cam.tenant_id),
                ("producerPrincipal", self.settings.producer_principal),
            ]
            if self.settings.origin_device_id:
                user_props.append(("deviceId", self.settings.origin_device_id))
            props.UserProperty = user_props
            self.client.publish(topic, payload, qos=0, properties=props)

    def state_payload(self, now: Optional[float] = None) -> dict[str, Any]:
        now = time.time() if now is None else now
        online = now - self.last_frame_ts <= max(3.0, self.settings.state_interval_sec * 2)
        latest_jpeg_ts = self.latest_jpeg_ts or self.last_pub_ts
        latest_age_ms = (
            None
            if latest_jpeg_ts <= 0
            else int(max(0.0, now - latest_jpeg_ts) * 1000)
        )
        demand = (
            self.demand_registry.demand_for_camera(self.cam, now)
            if self.demand_registry
            else None
        )
        capacity = (
            self.demand_registry.capacity_payload(self.scheduler, now)
            if self.demand_registry
            else {
                "activeDecoderCount": self.scheduler.active_count(),
                "maxDecoderWorkers": self.scheduler.max_workers,
                "activeFallbackCameras": None,
                "maxActiveFallbackCameras": getattr(self.settings, "max_active_fallback_cameras", None),
                "status": (
                    "capacity_wait"
                    if self.scheduler.active_count() >= self.scheduler.max_workers
                    else "available"
                ),
            }
        )
        return {
            "online": online,
            "status": "online" if online else "offline",
            "fps": round(self._fps(), 2),
            "errors": self.errors,
            "decoderActive": self.decoder_active,
            "activeDecoderCount": self.scheduler.active_count(),
            "decodeAttempts": self.decode_attempts,
            "decodeSkips": self.decode_skips,
            "errorStreak": self.error_streak,
            "latestJpegAgeMs": latest_age_ms,
            "processorState": {
                "status": self.last_schedule_status,
                "latestJpegAgeMs": latest_age_ms,
                "demandActive": demand is not None,
                "activeFallbackClients": (
                    None if demand is None else demand.active_fallback_clients
                ),
                "priority": None if demand is None else demand.priority,
                "targetFps": None if demand is None else demand.target_fps,
                "expiresAt": None if demand is None else demand.expires_at,
                "persistentFallbackEnabled": bool(
                    getattr(self.settings, "persistent_fallback_enabled", False)
                ),
                "persistentDecoderPromoted": False,
                "capacity": capacity,
            },
        }

    def _fps(self) -> float:
        if len(self.frame_times) < 2:
            return 0.0
        duration = self.frame_times[-1] - self.frame_times[0]
        if duration <= 0:
            return 0.0
        return len(self.frame_times) / duration

    def _send_ai(self, jpg_bytes: bytes) -> None:
        if not self.settings.ai_endpoint:
            return
        if self.settings.ai_fps <= 0:
            return
        now = time.time()
        if now - self.last_ai_ts < (1.0 / self.settings.ai_fps):
            return
        self.last_ai_ts = now
        headers = {"content-type": "image/jpeg"}
        if self.settings.ai_bearer_token:
            headers["authorization"] = f"Bearer {self.settings.ai_bearer_token}"
        req = urllib.request.Request(
            self.settings.ai_endpoint, data=jpg_bytes, headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=self.settings.ai_timeout_ms / 1000.0):
                pass
        except Exception as e:
            print(sanitize_log_line(f"[ai] send failed {self.cam.camera_id}: {e}"))

    def _publish_jpeg(self, img: Image.Image, ts: float) -> None:
        w, h = img.size
        scale = min(self.settings.sd_max_w / w, self.settings.sd_max_h / h, 1.0)
        new_w = int(w * scale)
        new_h = int(h * scale)
        if new_w != w or new_h != h:
            img = img.resize((new_w, new_h), Image.BILINEAR)
        buf = BytesIO()
        img.save(buf, format="JPEG", quality=self.settings.sd_jpeg_quality, optimize=True)
        jpg_bytes = buf.getvalue()
        props = mqtt.Properties(PacketTypes.PUBLISH)
        user_props = [
            ("tenantId", self.cam.tenant_id),
            ("ts", str(int(ts * 1000))),
            ("w", str(new_w)),
            ("h", str(new_h)),
            ("fps", f"{self._fps():.2f}"),
            ("producerPrincipal", self.settings.producer_principal),
        ]
        if self.settings.origin_device_id:
            user_props.append(("deviceId", self.settings.origin_device_id))
        props.UserProperty = user_props
        topic = expand_template(
            self.settings.sd_frame_topic_template,
            {
                "tenantId": self.cam.tenant_id,
                "agentId": self.cam.agent_id,
                "cameraId": self.cam.camera_id,
            },
        )
        self.latest_jpeg_bytes = jpg_bytes
        self.latest_jpeg_ts = ts
        self.client.publish(topic, jpg_bytes, qos=0, properties=props)
        self._send_ai(jpg_bytes)

    def _capture_frame_image(self) -> Optional[Image.Image]:
        rtsp_url = self._rtsp_url()
        read_timeout_sec = min(
            self.settings.rtsp_open_timeout_sec,
            self.settings.capture_timeout_sec,
        )
        opts = {
            "rtsp_transport": self.settings.rtsp_transport,
            "stimeout": timeout_us(self.settings.rtsp_open_timeout_sec),
            "rw_timeout": timeout_us(read_timeout_sec),
            "max_delay": timeout_us(read_timeout_sec),
        }
        container = av.open(rtsp_url, format="rtsp", options=opts)
        deadline = time.monotonic() + self.settings.capture_timeout_sec
        try:
            video_stream = next((s for s in container.streams if s.type == "video"), None)
            if not video_stream:
                print(f"[proc] no video stream for {self.cam.camera_id}")
                self.errors += 1
                return None
            for packet in container.demux(video_stream):
                if self.stop_event.is_set():
                    return None
                try:
                    frames = packet.decode()
                except Exception:
                    if time.monotonic() > deadline:
                        raise
                    continue
                for frame in frames:
                    if time.monotonic() > deadline:
                        raise TimeoutError(
                            f"capture timeout after {self.settings.capture_timeout_sec}s"
                        )
                    return frame.to_image()
                if time.monotonic() > deadline:
                    raise TimeoutError(
                        f"capture timeout after {self.settings.capture_timeout_sec}s"
                    )
            return None
        finally:
            container.close()
            trim_native_memory()

    def capture_once(self, now: Optional[float] = None) -> bool:
        now = time.time() if now is None else now
        demand = None
        if self.demand_registry:
            demand = self.demand_registry.demand_for_camera(self.cam, now)
            if demand is None and not self.settings.background_refresh_enabled:
                self.last_schedule_status = (
                    "capacity_wait"
                    if self.demand_registry.has_unexpired_demand_for_camera(self.cam, now)
                    else "idle"
                )
                return False
        interval = capture_interval_sec(self.settings, demand)
        if now - self.last_pub_ts < interval:
            self.last_schedule_status = "waiting-interval"
            return False
        if not self.scheduler.acquire():
            self.decode_skips += 1
            self.last_schedule_status = "capacity_wait"
            return False
        self.decoder_active = True
        self.decode_attempts += 1
        try:
            img = self._capture_frame_image()
            if img is None:
                self.last_schedule_status = "no-frame"
                return False
            self.last_frame_ts = now
            self.frame_times.append(now)
            self.last_pub_ts = now
            self._publish_jpeg(img, now)
            self.last_schedule_status = "captured"
            return True
        except Exception as e:
            print(sanitize_log_line(f"[proc] error {self.cam.camera_id}: {e}"))
            self.errors += 1
            self.last_schedule_status = "error"
            return False
        finally:
            self.decoder_active = False
            self.scheduler.release()

    def _run(self) -> None:
        print(
            sanitize_log_line(
                f"[proc] start {self.cam.agent_id}/{self.cam.camera_id} path={self.cam.sd_path}"
            )
        )
        next_capture_at = time.time() + initial_capture_offset_sec(
            self.cam.camera_id,
            self.settings,
        )
        while not self.stop_event.is_set():
            now = time.time()
            pending_demand = (
                self.demand_registry.demand_for_camera(self.cam, now)
                if self.demand_registry
                else None
            )
            next_capture_at = next_capture_at_with_pending_demand(
                now,
                next_capture_at,
                self.last_pub_ts,
                self.settings,
                pending_demand,
                error_streak=self.error_streak,
            )
            if now < next_capture_at:
                self.stop_event.wait(min(1.0, next_capture_at - now))
                continue
            errors_before = self.errors
            captured = self.capture_once(now)
            had_error = self.errors > errors_before
            if had_error:
                self.error_streak += 1
            elif captured:
                self.error_streak = 0
            if self.demand_registry and self.last_schedule_status in {
                "idle",
                "capacity_wait",
            }:
                next_capture_at = time.time() + 1.0
            else:
                demand = (
                    self.demand_registry.demand_for_camera(self.cam, time.time())
                    if self.demand_registry
                    else None
                )
                next_capture_at = next_capture_at_after_attempt(
                    time.time(),
                    self.settings,
                    had_error=had_error,
                    error_streak=self.error_streak,
                    demand=demand,
                )


def main() -> None:
    configure_av_logging()
    settings = load_settings()
    cameras = load_cameras(settings)
    settings.camera_count = max(1, len(cameras))
    demand_registry = FallbackDemandRegistry(settings)
    client = mqtt_connect(settings, demand_registry=demand_registry)
    scheduler = DecodeScheduler(settings.max_decoder_workers)

    workers = [
        CameraWorker(
            settings,
            cam,
            client,
            scheduler=scheduler,
            demand_registry=demand_registry,
        )
        for cam in cameras
    ]
    if not workers:
        print("[proc] no cameras configured; waiting for restart with generated manifest")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("Stopping...")
    finally:
        for w in workers:
            w.stop()
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()
