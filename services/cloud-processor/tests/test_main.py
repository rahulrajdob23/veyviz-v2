import json
import sys
import types
import unittest
from pathlib import Path
from unittest import mock


if "av" not in sys.modules:
    sys.modules["av"] = types.SimpleNamespace(open=mock.Mock())

MODULE_PATH = Path(__file__).resolve().parents[1] / "main.py"
MODULE = types.ModuleType("cloud_processor_main")
MODULE.__file__ = str(MODULE_PATH)
sys.modules[MODULE.__name__] = MODULE
exec(compile(MODULE_PATH.read_text(encoding="utf-8"), str(MODULE_PATH), "exec"), MODULE.__dict__)


def make_settings(**overrides):
    values = {
        "mqtt_uri": "mqtt://mqtt:1883",
        "mqtt_username": None,
        "mqtt_password": None,
        "mqtt_tls_enabled": False,
        "mqtt_tls_ca_cert_file": None,
        "mqtt_tls_client_cert_file": None,
        "mqtt_tls_client_key_file": None,
        "mqtt_tls_insecure_skip_verify": False,
        "rtsp_transport": "tcp",
        "rtsp_base": "rtsp://viewer:secret@mediamtx:8554",
        "sd_path_template": "tenants/{tenantId}/agents/{agentId}/{cameraId}/sd",
        "state_topic_template": "tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/proc/state",
        "sd_frame_topic_template": "tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/sd/frame",
        "sd_jpeg_fps": 1.0,
        "sd_jpeg_quality": 80,
        "sd_max_w": 426,
        "sd_max_h": 240,
        "state_interval_sec": 5.0,
        "retry_backoff": 3.0,
        "ai_endpoint": None,
        "ai_timeout_ms": 2000,
        "ai_bearer_token": None,
        "ai_fps": 1.0,
        "producer_principal": "processor",
        "origin_device_id": None,
        "tenant_id": "demo",
        "max_decoder_workers": 2,
        "rtsp_open_timeout_sec": 5.0,
        "capture_timeout_sec": 10.0,
        "rtsp_max_backoff_sec": 30.0,
        "camera_count": 1,
        "visible_fallback_fps": 1.0,
        "max_active_fallback_cameras": 6,
        "background_refresh_enabled": False,
        "camera_idle_close_sec": 20.0,
        "offline_backoff_min_sec": 10.0,
        "offline_backoff_max_sec": 120.0,
        "cache_max_age_sec": 10.0,
        "persistent_fallback_enabled": False,
    }
    values.update(overrides)
    return MODULE.Settings(**values)


def with_demand_settings(settings, **overrides):
    values = {
        "visible_fallback_fps": 1.0,
        "max_active_fallback_cameras": 6,
        "background_refresh_enabled": False,
        "camera_idle_close_sec": 20.0,
        "offline_backoff_min_sec": 10.0,
        "offline_backoff_max_sec": 120.0,
        "cache_max_age_sec": 10.0,
        "persistent_fallback_enabled": False,
    }
    values.update(overrides)
    for key, value in values.items():
        setattr(settings, key, value)
    return settings


class FakeClient:
    def __init__(self):
        self.published = []
        self.subscribed = None
        self.callback = None

    def publish(self, topic, payload, qos=0, properties=None):
        self.published.append(
            {
                "topic": topic,
                "payload": payload,
                "qos": qos,
                "properties": properties,
            }
        )

    def subscribe(self, topic, qos=0):
        self.subscribed = (topic, qos)
        return (MODULE.mqtt.MQTT_ERR_SUCCESS, 1)

    def message_callback_add(self, topic, callback):
        self.callback = (topic, callback)


class FakeSuccessReasonCode:
    value = 0

    def __str__(self):
        return "Success"


def json_bytes(value):
    return json.dumps(value).encode("utf-8")


def user_properties(properties):
    return dict(getattr(properties, "UserProperty", []) or [])


class FakeFrame:
    def __init__(self, image, key_frame=True):
        self.image = image
        self.key_frame = key_frame
        self.to_image_calls = 0

    def to_image(self):
        self.to_image_calls += 1
        return self.image


class FakePacket:
    def __init__(self, frames):
        self.frames = frames

    def decode(self):
        return self.frames


class FakeBadPacket:
    def decode(self):
        raise ValueError("bad packet")


class FakeContainer:
    def __init__(self, packets):
        self.streams = [types.SimpleNamespace(type="video")]
        self.packets = packets
        self.closed = False

    def demux(self, _stream):
        return self.packets

    def close(self):
        self.closed = True


class CloudProcessorTests(unittest.TestCase):
    def setUp(self):
        ticket = mock.patch.object(MODULE, "request_preview_read_ticket", return_value="fixture-read-ticket")
        self.read_ticket = ticket.start()
        self.addCleanup(ticket.stop)

    def test_dockerfile_starts_with_virtualenv_python_and_mqtt_key_owner(self):
        dockerfile = (MODULE_PATH.parent / "Dockerfile").read_text(encoding="utf-8")

        self.assertIn("RUN chown -R 1000:1000 /app /opt/venv", dockerfile)
        self.assertIn("USER 1000:1000", dockerfile)
        self.assertIn('ENTRYPOINT ["/opt/venv/bin/python"]', dockerfile)
        self.assertIn('CMD ["main.py"]', dockerfile)

    def test_load_settings_reads_demand_driven_defaults(self):
        with mock.patch.dict(MODULE.os.environ, {}, clear=True):
            settings = MODULE.load_settings()

        self.assertEqual(settings.visible_fallback_fps, 1.0)
        self.assertEqual(settings.max_active_fallback_cameras, 6)
        self.assertFalse(settings.background_refresh_enabled)
        self.assertEqual(settings.camera_idle_close_sec, 20.0)
        self.assertEqual(settings.offline_backoff_min_sec, 10.0)
        self.assertEqual(settings.offline_backoff_max_sec, 120.0)
        self.assertEqual(settings.cache_max_age_sec, 10.0)
        self.assertFalse(settings.persistent_fallback_enabled)

    def test_load_settings_reads_decoder_worker_cap(self):
        with mock.patch.dict(
            MODULE.os.environ,
            {
                "PROCESSOR_MAX_DECODER_WORKERS": "3",
                "PROCESSOR_RTSP_OPEN_TIMEOUT_SEC": "4.5",
                "PROCESSOR_CAPTURE_TIMEOUT_SEC": "8.5",
                "PROCESSOR_RTSP_MAX_BACKOFF_SEC": "12.5",
            },
            clear=False,
        ):
            settings = MODULE.load_settings()
        self.assertEqual(settings.max_decoder_workers, 3)
        self.assertEqual(settings.rtsp_open_timeout_sec, 4.5)
        self.assertEqual(settings.capture_timeout_sec, 8.5)
        self.assertEqual(settings.rtsp_max_backoff_sec, 12.5)

    def test_capture_interval_uses_allowed_fallback_fps(self):
        self.assertEqual(MODULE.capture_interval_sec(make_settings(sd_jpeg_fps=1.0)), 1.0)
        self.assertEqual(MODULE.capture_interval_sec(make_settings(sd_jpeg_fps=2.0)), 0.5)
        self.assertEqual(MODULE.capture_interval_sec(make_settings(sd_jpeg_fps=0.0)), 10.0)

    def test_demand_capture_interval_uses_target_fps_not_fleet_size(self):
        settings = with_demand_settings(
            make_settings(sd_jpeg_fps=1.0, camera_count=50, max_decoder_workers=2),
            visible_fallback_fps=1.0,
        )
        registry = MODULE.FallbackDemandRegistry(settings)
        registry.update(
            MODULE.FallbackDemand(
                tenant_id="demo",
                agent_id="agent-1",
                camera_id="camera-1",
                active_fallback_clients=1,
                priority=1,
                target_fps=2.0,
                expires_at=100.0,
            ),
            now=10.0,
        )
        cam = MODULE.CameraConfig(
            "agent-1",
            "camera-1",
            "tenants/demo/agents/agent-1/camera-1/sd",
            tenant_id="demo",
        )

        self.assertEqual(MODULE.capture_interval_sec(settings, registry.demand_for_camera(cam, 10.0)), 0.5)

    def test_demand_registry_parses_mqtt_message_and_zero_demand_removes_camera(self):
        settings = with_demand_settings(make_settings())
        registry = MODULE.FallbackDemandRegistry(settings)
        msg = types.SimpleNamespace(
            topic="tenants/demo/agents/agent-1/cameras/camera-1/sd/fallback-demand",
            payload=json_bytes(
                {
                    "tenantId": "demo",
                    "activeFallbackClients": 2,
                    "priority": 8,
                    "targetFps": 3,
                    "expiresAt": 100,
                }
            ),
            properties=None,
        )

        registry.handle_mqtt_message(None, None, msg, now=10.0)
        demand = registry.demand_for_camera(
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            now=10.0,
        )

        self.assertIsNotNone(demand)
        self.assertEqual(demand.active_fallback_clients, 2)
        self.assertEqual(demand.priority, 8)
        self.assertEqual(demand.target_fps, 3.0)

        zero_msg = types.SimpleNamespace(
            topic="tenants/demo/agents/agent-1/cameras/camera-1/sd/fallback-demand",
            payload=json_bytes(
                {
                    "tenantId": "demo",
                    "activeFallbackClients": 0,
                    "priority": 8,
                    "targetFps": 3,
                    "expiresAt": 100,
                }
            ),
            properties=None,
        )
        registry.handle_mqtt_message(None, None, zero_msg, now=11.0)

        self.assertIsNone(
            registry.demand_for_camera(
                MODULE.CameraConfig(
                    "agent-1",
                    "camera-1",
                    "tenants/demo/agents/agent-1/camera-1/sd",
                    tenant_id="demo",
                ),
                now=11.0,
            )
        )

    def test_demand_registry_clamps_direct_mqtt_fps_and_expiry(self):
        settings = with_demand_settings(make_settings(camera_idle_close_sec=20.0))
        registry = MODULE.FallbackDemandRegistry(settings)
        msg = types.SimpleNamespace(
            topic="tenants/demo/agents/agent-1/cameras/camera-1/sd/fallback-demand",
            payload=json_bytes(
                {
                    "tenantId": "demo",
                    "activeFallbackClients": 1,
                    "priority": "visible",
                    "targetFps": 500,
                    "expiresAt": 9_999_999,
                }
            ),
            properties=None,
        )

        registry.handle_mqtt_message(None, None, msg, now=10.0)
        demand = registry.demand_for_camera(
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            now=10.0,
        )

        self.assertIsNotNone(demand)
        self.assertEqual(demand.target_fps, 5.0)
        self.assertEqual(demand.expires_at, 70.0)

    def test_demand_registry_maps_text_priority_to_numeric_rank(self):
        settings = with_demand_settings(make_settings())
        registry = MODULE.FallbackDemandRegistry(settings)
        msg = types.SimpleNamespace(
            topic="tenants/demo/agents/agent-1/cameras/camera-1/sd/fallback-demand",
            payload=json_bytes(
                {
                    "tenantId": "demo",
                    "activeFallbackClients": 1,
                    "priority": "focused",
                    "targetFps": 1,
                    "expiresAt": 100,
                }
            ),
            properties=None,
        )

        registry.handle_mqtt_message(None, None, msg, now=10.0)
        demand = registry.demand_for_camera(
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            now=10.0,
        )

        self.assertIsNotNone(demand)
        self.assertEqual(demand.priority, 30)

    def test_demand_registry_maps_thumbnail_priority_below_visible_rank(self):
        settings = with_demand_settings(make_settings())
        registry = MODULE.FallbackDemandRegistry(settings)
        msg = types.SimpleNamespace(
            topic="tenants/demo/agents/agent-1/cameras/camera-1/sd/fallback-demand",
            payload=json_bytes(
                {
                    "tenantId": "demo",
                    "activeFallbackClients": 1,
                    "priority": "thumbnail",
                    "targetFps": 1,
                    "expiresAt": 100,
                }
            ),
            properties=None,
        )

        registry.handle_mqtt_message(None, None, msg, now=10.0)
        demand = registry.demand_for_camera(
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            now=10.0,
        )

        self.assertIsNotNone(demand)
        self.assertEqual(demand.priority, 10)

    def test_no_demand_does_not_open_rtsp_when_background_refresh_disabled(self):
        settings = with_demand_settings(make_settings(), background_refresh_enabled=False)
        registry = MODULE.FallbackDemandRegistry(settings)
        worker = MODULE.CameraWorker(
            settings,
            MODULE.CameraConfig("agent-1", "camera-1", "tenants/demo/agents/agent-1/camera-1/sd", tenant_id="demo"),
            FakeClient(),
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            demand_registry=registry,
            autostart=False,
        )

        with mock.patch.object(MODULE.av, "open") as av_open:
            captured = worker.capture_once(now=10.0)

        self.assertFalse(captured)
        av_open.assert_not_called()
        self.assertEqual(worker.decode_attempts, 0)
        self.assertEqual(worker.last_schedule_status, "idle")
        self.assertEqual(worker.state_payload(now=10.0)["processorState"]["status"], "idle")

    def test_persistent_fallback_flag_is_reported_without_promoting_idle_cameras(self):
        settings = with_demand_settings(
            make_settings(),
            background_refresh_enabled=False,
            persistent_fallback_enabled=True,
        )
        registry = MODULE.FallbackDemandRegistry(settings)
        worker = MODULE.CameraWorker(
            settings,
            MODULE.CameraConfig("agent-1", "camera-1", "tenants/demo/agents/agent-1/camera-1/sd", tenant_id="demo"),
            FakeClient(),
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            demand_registry=registry,
            autostart=False,
        )

        with mock.patch.object(MODULE.av, "open") as av_open:
            captured = worker.capture_once(now=10.0)

        self.assertFalse(captured)
        av_open.assert_not_called()
        payload = worker.state_payload(now=10.0)
        self.assertTrue(payload["processorState"]["persistentFallbackEnabled"])
        self.assertFalse(payload["processorState"]["persistentDecoderPromoted"])
        self.assertEqual(payload["processorState"]["status"], "idle")

    def test_fifty_cameras_with_two_demands_schedules_only_demanded_cameras(self):
        settings = with_demand_settings(
            make_settings(camera_count=50, max_decoder_workers=2),
            max_active_fallback_cameras=6,
        )
        registry = MODULE.FallbackDemandRegistry(settings)
        for camera_id in ("camera-2", "camera-40"):
            registry.update(
                MODULE.FallbackDemand(
                    tenant_id="demo",
                    agent_id="agent-1",
                    camera_id=camera_id,
                    active_fallback_clients=1,
                    priority=1,
                    target_fps=1,
                    expires_at=100.0,
                ),
                now=10.0,
            )
        workers = [
            MODULE.CameraWorker(
                settings,
                MODULE.CameraConfig("agent-1", f"camera-{idx}", f"tenants/demo/agents/agent-1/camera-{idx}/sd", tenant_id="demo"),
                FakeClient(),
                scheduler=MODULE.DecodeScheduler(max_workers=2),
                demand_registry=registry,
                autostart=False,
            )
            for idx in range(50)
        ]

        with mock.patch.object(MODULE.av, "open") as av_open:
            for worker in workers:
                worker.capture_once(now=10.0)

        self.assertEqual(av_open.call_count, 2)
        attempted = {worker.cam.camera_id for worker in workers if worker.decode_attempts}
        self.assertEqual(attempted, {"camera-2", "camera-40"})

    def test_priority_wins_when_active_demand_exceeds_camera_capacity(self):
        settings = with_demand_settings(make_settings(), max_active_fallback_cameras=2)
        registry = MODULE.FallbackDemandRegistry(settings)
        for camera_id, priority in (
            ("low", 1),
            ("high", 20),
            ("middle", 5),
        ):
            registry.update(
                MODULE.FallbackDemand(
                    tenant_id="demo",
                    agent_id="agent-1",
                    camera_id=camera_id,
                    active_fallback_clients=1,
                    priority=priority,
                    target_fps=1,
                    expires_at=100.0,
                ),
                now=10.0,
            )

        active = registry.active_snapshot(now=10.0)

        self.assertEqual([item.camera_id for item in active], ["high", "middle"])
        self.assertIsNone(
            registry.demand_for_camera(
                MODULE.CameraConfig("agent-1", "low", "tenants/demo/agents/agent-1/low/sd", tenant_id="demo"),
                now=10.0,
            )
        )

    def test_over_cap_worker_waits_and_exposes_capacity_without_opening_rtsp(self):
        settings = with_demand_settings(make_settings(max_decoder_workers=1), max_active_fallback_cameras=2)
        registry = MODULE.FallbackDemandRegistry(settings)
        registry.update(
            MODULE.FallbackDemand("demo", "agent-1", "camera-1", 1, 10, 1, 100.0),
            now=10.0,
        )
        scheduler = MODULE.DecodeScheduler(max_workers=1)
        self.assertTrue(scheduler.acquire())
        worker = MODULE.CameraWorker(
            settings,
            MODULE.CameraConfig("agent-1", "camera-1", "tenants/demo/agents/agent-1/camera-1/sd", tenant_id="demo"),
            FakeClient(),
            scheduler=scheduler,
            demand_registry=registry,
            autostart=False,
        )

        with mock.patch.object(MODULE.av, "open") as av_open:
            captured = worker.capture_once(now=10.0)

        self.assertFalse(captured)
        self.assertEqual(worker.decode_skips, 1)
        self.assertEqual(worker.last_schedule_status, "capacity_wait")
        av_open.assert_not_called()
        payload = worker.state_payload(now=10.0)
        self.assertEqual(payload["processorState"]["status"], "capacity_wait")
        self.assertEqual(payload["processorState"]["capacity"]["activeDecoderCount"], 1)
        self.assertEqual(payload["processorState"]["capacity"]["maxDecoderWorkers"], 1)
        self.assertEqual(payload["processorState"]["capacity"]["status"], "capacity_wait")

    def test_mqtt_connect_subscribes_to_fallback_demand_topic(self):
        settings = with_demand_settings(make_settings(retry_backoff=0.25))
        registry = MODULE.FallbackDemandRegistry(settings)
        fake_client = FakeClient()
        fake_client.connect = mock.Mock()
        fake_client.loop_start = mock.Mock()

        with mock.patch.object(MODULE.mqtt, "Client", return_value=fake_client):
            client = MODULE.mqtt_connect(settings, demand_registry=registry)

        self.assertIs(client, fake_client)
        self.assertEqual(
            fake_client.callback[0],
            "tenants/+/agents/+/cameras/+/sd/fallback-demand",
        )
        fake_client.on_connect(fake_client, None, None, 0)
        self.assertEqual(
            fake_client.subscribed,
            ("tenants/+/agents/+/cameras/+/sd/fallback-demand", 0),
        )

    def test_mqtt_connect_subscribes_when_mqtt5_reason_code_is_success(self):
        settings = with_demand_settings(make_settings(retry_backoff=0.25))
        registry = MODULE.FallbackDemandRegistry(settings)
        fake_client = FakeClient()
        fake_client.connect = mock.Mock()
        fake_client.loop_start = mock.Mock()

        with mock.patch.object(MODULE.mqtt, "Client", return_value=fake_client):
            MODULE.mqtt_connect(settings, demand_registry=registry)

        fake_client.on_connect(fake_client, None, None, FakeSuccessReasonCode())
        self.assertEqual(
            fake_client.subscribed,
            ("tenants/+/agents/+/cameras/+/sd/fallback-demand", 0),
        )

    def test_mqtt_connect_does_not_subscribe_when_connect_failed(self):
        settings = with_demand_settings(make_settings(retry_backoff=0.25))
        registry = MODULE.FallbackDemandRegistry(settings)
        fake_client = FakeClient()
        fake_client.connect = mock.Mock()
        fake_client.loop_start = mock.Mock()

        with mock.patch.object(MODULE.mqtt, "Client", return_value=fake_client):
            MODULE.mqtt_connect(settings, demand_registry=registry)

        fake_client.on_connect(fake_client, None, None, 135)
        self.assertIsNone(fake_client.subscribed)

    def test_load_camera_items_preserves_tenant_id(self):
        items = MODULE.load_camera_items(
            '[{"tenantId":"demo","agentId":"agent-1","cameraId":"camera-1"}]',
            make_settings(),
        )

        self.assertIsNotNone(items)
        self.assertEqual(items[0].tenant_id, "demo")

    def test_load_camera_items_rejects_tenantless_manifest_entries(self):
        items = MODULE.load_camera_items(
            '[{"agentId":"agent-1","cameraId":"camera-1"}]',
            make_settings(tenant_id="fallback-tenant"),
        )

        self.assertEqual(items, [])

    def test_load_settings_does_not_invent_default_tenant(self):
        with mock.patch.dict(
            MODULE.os.environ,
            {"PROCESSOR_TENANT_ID": "", "TENANT_ID": ""},
            clear=False,
        ):
            settings = MODULE.load_settings()

        self.assertEqual(settings.tenant_id, "")

    def test_camera_config_rejects_blank_tenant_id(self):
        with self.assertRaisesRegex(ValueError, "tenant_id is required"):
            MODULE.CameraConfig(
                agent_id="agent-1",
                camera_id="camera-1",
                sd_path="tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="",
            )

    def test_publish_jpeg_includes_tenant_user_property(self):
        client = FakeClient()
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            client,
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            autostart=False,
        )

        worker._publish_jpeg(MODULE.Image.new("RGB", (852, 480), color="black"), ts=10.0)

        payload = client.published[-1]["payload"]
        with MODULE.Image.open(MODULE.BytesIO(payload)) as image:
            image.load()
            self.assertEqual(image.format, "JPEG")
            self.assertEqual(image.mode, "RGB")
            self.assertEqual(image.size, (426, 240))

        props = user_properties(client.published[-1]["properties"])
        self.assertEqual(props["tenantId"], "demo")
        self.assertEqual(
            client.published[-1]["topic"],
            "tenants/demo/agents/agent-1/cameras/camera-1/sd/frame",
        )

    def test_capture_interval_does_not_scale_by_total_registered_cameras(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            camera_count=50,
            max_decoder_workers=2,
        )

        self.assertEqual(MODULE.capture_interval_sec(settings), 1.0)

    def test_initial_capture_offset_spreads_camera_workers(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            camera_count=50,
            max_decoder_workers=2,
        )

        first = MODULE.initial_capture_offset_sec("camera-a", settings)
        second = MODULE.initial_capture_offset_sec("camera-b", settings)

        self.assertGreaterEqual(first, 0.0)
        self.assertLess(first, 1.0)
        self.assertGreaterEqual(second, 0.0)
        self.assertLess(second, 1.0)
        self.assertNotEqual(first, second)

    def test_error_retry_delay_respects_backoff(self):
        settings = make_settings(sd_jpeg_fps=4.0, retry_backoff=3.0)

        self.assertEqual(MODULE.next_capture_delay_sec(settings, had_error=False), 0.25)
        self.assertEqual(MODULE.next_capture_delay_sec(settings, had_error=True), 3.0)
        self.assertEqual(
            MODULE.next_capture_delay_sec(settings, had_error=True, error_streak=2),
            6.0,
        )
        self.assertEqual(
            MODULE.next_capture_delay_sec(settings, had_error=True, error_streak=8),
            30.0,
        )

    def test_next_capture_time_uses_completion_time(self):
        settings = make_settings(sd_jpeg_fps=1.0, retry_backoff=3.0)

        self.assertEqual(
            MODULE.next_capture_at_after_attempt(20.0, settings, had_error=False),
            21.0,
        )
        self.assertEqual(
            MODULE.next_capture_at_after_attempt(
                20.0,
                settings,
                had_error=True,
                error_streak=1,
            ),
            23.0,
        )

    def test_next_capture_time_for_demand_uses_target_fps_not_fleet_size(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            camera_count=50,
            max_decoder_workers=2,
            retry_backoff=3.0,
        )
        demand = MODULE.FallbackDemand("demo", "agent-1", "camera-1", 1, 20, 2.0, 100.0)

        self.assertEqual(MODULE.next_capture_delay_sec(settings, demand=demand), 0.5)
        self.assertEqual(
            MODULE.next_capture_at_after_attempt(20.0, settings, demand=demand),
            20.5,
        )

    def test_demand_error_retry_uses_offline_backoff(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            retry_backoff=3.0,
            rtsp_max_backoff_sec=30.0,
            offline_backoff_min_sec=10.0,
            offline_backoff_max_sec=120.0,
        )
        demand = MODULE.FallbackDemand("demo", "agent-1", "camera-1", 1, 20, 1.0, 100.0)

        self.assertEqual(
            MODULE.next_capture_delay_sec(
                settings,
                had_error=True,
                error_streak=1,
                demand=demand,
            ),
            10.0,
        )
        self.assertEqual(
            MODULE.next_capture_delay_sec(
                settings,
                had_error=True,
                error_streak=8,
                demand=demand,
            ),
            120.0,
        )

    def test_pending_demand_shortens_fleet_scaled_wait(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            camera_count=50,
            max_decoder_workers=2,
        )
        demand = MODULE.FallbackDemand("demo", "agent-1", "camera-1", 1, 20, 2.0, 100.0)

        self.assertEqual(
            MODULE.next_capture_at_with_pending_demand(
                now=10.0,
                next_capture_at=35.0,
                last_pub_ts=0.0,
                settings=settings,
                demand=demand,
            ),
            10.0,
        )
        self.assertEqual(
            MODULE.next_capture_at_with_pending_demand(
                now=10.0,
                next_capture_at=35.0,
                last_pub_ts=9.75,
                settings=settings,
                demand=demand,
            ),
            10.25,
        )

    def test_pending_demand_does_not_cancel_error_backoff(self):
        settings = make_settings(
            sd_jpeg_fps=1.0,
            camera_count=50,
            max_decoder_workers=2,
        )
        demand = MODULE.FallbackDemand("demo", "agent-1", "camera-1", 1, 20, 2.0, 100.0)

        self.assertEqual(
            MODULE.next_capture_at_with_pending_demand(
                now=10.0,
                next_capture_at=35.0,
                last_pub_ts=0.0,
                settings=settings,
                demand=demand,
                error_streak=1,
            ),
            35.0,
        )

    def test_sanitize_log_line_redacts_rtsp_userinfo(self):
        line = (
            "rtsp=rtsp://viewer:secret@mediamtx:8554/agents/a/c/sd "
            "token=abc Authorization: Bearer secret-token "
            "headers={'authorization': 'Bearer dict-secret'} "
            "bare=Bearer bare-secret "
            "url=https://ai.example/process?client_secret=query-secret"
        )

        sanitized = MODULE.sanitize_log_line(line)

        self.assertIn("rtsp://[REDACTED-CREDENTIALS]mediamtx:8554/agents/a/c/sd", sanitized)
        self.assertNotIn("rtsp://[REDACTED]@", sanitized)
        self.assertNotIn("viewer:secret", sanitized)
        self.assertNotIn("token=abc", sanitized)
        self.assertNotIn("secret-token", sanitized)
        self.assertNotIn("dict-secret", sanitized)
        self.assertNotIn("bare-secret", sanitized)
        self.assertNotIn("query-secret", sanitized)
        self.assertIn("Authorization: Bearer [REDACTED]", sanitized)

    def test_timeout_us_clamps_and_formats_microseconds(self):
        self.assertEqual(MODULE.timeout_us(5.0), "5000000")
        self.assertEqual(MODULE.timeout_us(0.01), "100000")

    def test_configure_av_logging_is_optional(self):
        original_logging = getattr(MODULE.av, "logging", None)
        try:
            MODULE.av.logging = types.SimpleNamespace(
                PANIC=0,
                set_level=mock.Mock(),
            )

            MODULE.configure_av_logging()

            MODULE.av.logging.set_level.assert_called_once_with(0)
        finally:
            if original_logging is None:
                delattr(MODULE.av, "logging")
            else:
                MODULE.av.logging = original_logging

    def test_mqtt_connect_retries_transient_resolution_failure(self):
        settings = make_settings(retry_backoff=0.25)
        fake_client = mock.Mock()
        fake_client.connect.side_effect = [
            OSError("host mqtt password=secret-token"),
            None,
        ]

        with mock.patch.object(MODULE.mqtt, "Client", return_value=fake_client), mock.patch.object(
            MODULE.time,
            "sleep",
        ) as sleep, mock.patch("builtins.print") as printed:
            client = MODULE.mqtt_connect(settings, retry_delay_sec=0.25)

        self.assertIs(client, fake_client)
        self.assertEqual(fake_client.connect.call_count, 2)
        sleep.assert_called_once_with(0.25)
        fake_client.loop_start.assert_called_once()
        message = printed.call_args_list[0].args[0]
        self.assertIn("connect failed", message)
        self.assertNotIn("secret-token", message)

    def test_decode_scheduler_enforces_max_active_decoders(self):
        scheduler = MODULE.DecodeScheduler(max_workers=2)

        self.assertTrue(scheduler.acquire())
        self.assertTrue(scheduler.acquire())
        self.assertFalse(scheduler.acquire())
        self.assertEqual(scheduler.active_count(), 2)

        scheduler.release()
        self.assertEqual(scheduler.active_count(), 1)
        self.assertTrue(scheduler.acquire())

    def test_capture_once_does_not_open_rtsp_when_scheduler_full(self):
        scheduler = MODULE.DecodeScheduler(max_workers=1)
        self.assertTrue(scheduler.acquire())
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=scheduler,
            autostart=False,
        )

        with mock.patch.object(MODULE.av, "open") as av_open:
            captured = worker.capture_once(now=10.0)

        self.assertFalse(captured)
        self.assertEqual(worker.decode_skips, 1)
        av_open.assert_not_called()

    def test_ai_error_log_is_sanitized(self):
        worker = MODULE.CameraWorker(
            make_settings(
                ai_endpoint="https://ai.example/process?token=query-token",
                ai_bearer_token="bearer-token",
            ),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            autostart=False,
        )

        with mock.patch.object(
            MODULE.urllib.request,
            "urlopen",
            side_effect=RuntimeError(
                "{'authorization': 'Bearer bearer-token'} "
                "https://ai.example/process?token=query-token"
            ),
        ), mock.patch("builtins.print") as printed:
            worker._send_ai(b"jpeg")

        message = printed.call_args.args[0]
        self.assertNotIn("bearer-token", message)
        self.assertNotIn("query-token", message)
        self.assertIn("Bearer [REDACTED]", message)

    def test_capture_once_releases_decoder_slot_on_exception(self):
        scheduler = MODULE.DecodeScheduler(max_workers=1)
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=scheduler,
            autostart=False,
        )

        with mock.patch.object(
            worker,
            "_capture_frame_image",
            side_effect=TimeoutError("capture timeout"),
        ), mock.patch("builtins.print"):
            captured = worker.capture_once(now=10.0)

        self.assertFalse(captured)
        self.assertFalse(worker.decoder_active)
        self.assertEqual(scheduler.active_count(), 0)

    def test_capture_once_decodes_only_one_frame_per_allowed_interval(self):
        scheduler = MODULE.DecodeScheduler(max_workers=1)
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=scheduler,
            autostart=False,
        )
        image = MODULE.Image.new("RGB", (640, 360), color="black")
        first = FakeFrame(image)
        second = FakeFrame(image)
        container = FakeContainer([FakePacket([first, second])])

        with mock.patch.object(MODULE.av, "open", return_value=container) as av_open:
            captured = worker.capture_once(now=10.0)

        self.assertTrue(captured)
        self.assertEqual(worker.decode_attempts, 1)
        self.assertEqual(first.to_image_calls, 1)
        self.assertEqual(second.to_image_calls, 0)
        self.assertTrue(container.closed)
        av_open.assert_called_once()
        self.assertEqual(av_open.call_args.kwargs["options"]["stimeout"], "5000000")
        self.assertEqual(av_open.call_args.kwargs["options"]["rw_timeout"], "5000000")

        with mock.patch.object(MODULE.av, "open") as second_open:
            self.assertFalse(worker.capture_once(now=10.4))
        second_open.assert_not_called()

    def test_capture_frame_image_returns_first_decoded_frame(self):
        scheduler = MODULE.DecodeScheduler(max_workers=1)
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=scheduler,
            autostart=False,
        )
        gray_image = MODULE.Image.new("RGB", (640, 360), color="gray")
        clean_image = MODULE.Image.new("RGB", (640, 360), color="black")
        first = FakeFrame(gray_image, key_frame=0)
        second = FakeFrame(clean_image, key_frame=True)
        container = FakeContainer([FakePacket([first]), FakePacket([second])])

        with mock.patch.object(MODULE.av, "open", return_value=container):
            captured = worker._capture_frame_image()

        self.assertIs(captured, gray_image)
        self.assertEqual(first.to_image_calls, 1)
        self.assertEqual(second.to_image_calls, 0)
        self.assertTrue(container.closed)

    def test_capture_frame_image_skips_bad_packets_before_keyframe(self):
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            autostart=False,
        )
        clean_image = MODULE.Image.new("RGB", (640, 360), color="black")
        clean_frame = FakeFrame(clean_image, key_frame=True)
        container = FakeContainer([FakeBadPacket(), FakePacket([clean_frame])])

        with mock.patch.object(MODULE.av, "open", return_value=container):
            captured = worker._capture_frame_image()

        self.assertIs(captured, clean_image)
        self.assertEqual(clean_frame.to_image_calls, 1)
        self.assertTrue(container.closed)

    def test_state_payload_reports_decoder_activity_and_cache(self):
        worker = MODULE.CameraWorker(
            make_settings(),
            MODULE.CameraConfig(
                "agent-1",
                "camera-1",
                "tenants/demo/agents/agent-1/camera-1/sd",
                tenant_id="demo",
            ),
            FakeClient(),
            scheduler=MODULE.DecodeScheduler(max_workers=1),
            autostart=False,
        )
        worker.last_frame_ts = 100.0
        worker.last_pub_ts = 101.0
        worker.decoder_active = False
        worker.decode_attempts = 4
        worker.decode_skips = 2

        payload = worker.state_payload(now=102.0)

        self.assertTrue(payload["online"])
        self.assertFalse(payload["decoderActive"])
        self.assertEqual(payload["decodeAttempts"], 4)
        self.assertEqual(payload["decodeSkips"], 2)
        self.assertEqual(payload["errorStreak"], 0)
        self.assertEqual(payload["latestJpegAgeMs"], 1000)


class PreviewReadTicketTests(unittest.TestCase):
    def setUp(self):
        self.cam = MODULE.CameraConfig("agent", "cam", "tenants/demo/agents/agent/cam/sd", "demo")
        self.settings = make_settings(
            read_ticket_api_base="https://gateway.internal:4000",
            read_ticket_token_file="/run/token",
            read_ticket_ca_file="/run/ca.crt",
        )
        self.data = {"data": {
            "agentId": "agent", "cameraId": "cam", "variant": "sd", "path": self.cam.sd_path,
            "token": "signed-camera-ticket", "expiresAt": "2099-01-01T00:00:00Z",
        }}
        self.file = mock.patch("builtins.open", mock.mock_open(read_data="service-credential\n"))
        self.file.start()
        self.addCleanup(self.file.stop)
        self.context = mock.patch.object(MODULE.ssl, "create_default_context")
        self.ssl_context = self.context.start()
        self.addCleanup(self.context.stop)
        self.url = mock.patch.object(MODULE.urllib.request, "urlopen")
        self.urlopen = self.url.start()
        self.addCleanup(self.url.stop)
        self.urlopen.return_value.__enter__.return_value.read.side_effect = lambda _: json_bytes(self.data)

    def test_requests_exact_scope_with_machine_token_and_verified_tls(self):
        token = MODULE.request_preview_read_ticket(self.settings, self.cam)
        self.assertEqual(token, "signed-camera-ticket")
        request = self.urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "https://gateway.internal:4000/api/internal/live-preview/read-ticket")
        self.assertEqual(request.get_header("X-internal-token"), "service-credential")
        self.assertEqual(json.loads(request.data), {
            "tenantId": "demo", "agentId": "agent", "cameraId": "cam", "sourcePath": self.cam.sd_path,
        })
        self.assertEqual(self.urlopen.call_args.kwargs["timeout"], 3)
        self.ssl_context.assert_called_once_with(cafile="/run/ca.crt")

    def test_rejects_missing_or_insecure_authority_and_foreign_source_before_network(self):
        for base in ["", "http://gateway.internal", "https://user:password@gateway.internal"]:
            with self.subTest(base=base), self.assertRaises(RuntimeError):
                MODULE.request_preview_read_ticket(make_settings(read_ticket_api_base=base), self.cam)
        with self.assertRaises(RuntimeError):
            MODULE.request_preview_read_ticket(self.settings, MODULE.CameraConfig("agent", "cam", "tenants/foreign/agents/agent/cam/sd", "demo"))
        self.urlopen.assert_not_called()

    def test_rejects_foreign_variant_camera_path_or_expired_response(self):
        for key, value in [("variant", "hd_ai"), ("cameraId", "other"), ("path", "other"), ("token", ""), ("expiresAt", "2000-01-01T00:00:00Z")]:
            original = self.data["data"][key]
            self.data["data"][key] = value
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                MODULE.request_preview_read_ticket(self.settings, self.cam)
            self.data["data"][key] = original

    def test_missing_credential_and_denied_authority_fail_closed_without_disclosure(self):
        with mock.patch("builtins.open", side_effect=FileNotFoundError("private-path")), self.assertRaisesRegex(RuntimeError, "credential unavailable"):
            MODULE.request_preview_read_ticket(self.settings, self.cam)
        self.urlopen.assert_not_called()
        self.urlopen.side_effect = MODULE.urllib.error.HTTPError("https://private", 403, "secret-response", {}, None)
        with self.assertRaisesRegex(RuntimeError, "denied HTTP 403") as raised:
            MODULE.request_preview_read_ticket(self.settings, self.cam)
        self.assertNotIn("secret-response", str(raised.exception))

    def test_worker_uses_fresh_scoped_ticket_on_each_capture_url(self):
        worker = MODULE.CameraWorker(self.settings, self.cam, FakeClient(), MODULE.DecodeScheduler(1), autostart=False)
        with mock.patch.object(MODULE, "request_preview_read_ticket", side_effect=["first+ticket", "second/ticket"]) as issuer:
            first, second = worker._rtsp_url(), worker._rtsp_url()
        self.assertEqual(MODULE.urllib.parse.parse_qs(MODULE.urllib.parse.urlsplit(first).query), {"jwt": ["first+ticket"]})
        self.assertEqual(MODULE.urllib.parse.parse_qs(MODULE.urllib.parse.urlsplit(second).query), {"jwt": ["second/ticket"]})
        self.assertEqual(issuer.call_count, 2)

    def test_runtime_error_logs_remove_signed_read_credentials(self):
        safe = MODULE.sanitize_log_line("rtsp://reader:password@mediamtx/stream?jwt=private-ticket&other=1")
        self.assertNotIn("password", safe)
        self.assertNotIn("private-ticket", safe)


if __name__ == "__main__":
    unittest.main()
