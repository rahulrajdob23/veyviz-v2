import importlib.util
import json
import sys
import types
from pathlib import Path
from unittest import TestCase, main


def load_module():
    sys.modules.setdefault(
        "redis",
        types.SimpleNamespace(Redis=object, from_url=lambda *args, **kwargs: None),
    )
    module_path = Path(__file__).with_name("redis_publisher_publish_loop.py")
    spec = importlib.util.spec_from_file_location("redis_publisher_publish_loop", module_path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class FakeRedis:
    def __init__(self):
        self.messages = []

    def xadd(self, stream, fields, maxlen, approximate):
        message_id = f"{len(self.messages) + 1}-0"
        self.messages.append(
            {
                "stream": stream,
                "fields": fields,
                "maxlen": maxlen,
                "approximate": approximate,
                "message_id": message_id,
            }
        )
        return message_id


class RedisPublisherPublishLoopTest(TestCase):
    def test_publish_once_uses_registered_camera_mapping_for_ui_visible_data(self):
        module = load_module()
        publisher = module.TenantPublisher(
            tenant_id="kgf-studio",
            redis_url="rediss://redis_kgf_writer:secret@redis.tailnet.test:16379/0",
            username="redis_kgf_writer",
        )
        camera_targets = module.parse_camera_targets(
            [
                "kgf-studio=full_screen_cinemas_ground:Gate-cam-01",
                "kgf-studio=full_screen_cinemas_ground:Gate-cam-02",
            ]
        )
        client = FakeRedis()

        published = module.publish_once(
            client,
            publisher,
            ["img:stream"],
            "external-ai-loop",
            5,
            camera_targets,
            20000,
            "run-1",
            1,
        )

        self.assertEqual(published, [("tenant:kgf-studio:img:stream", "1-0")])
        message = client.messages[0]
        self.assertEqual(message["stream"], "tenant:kgf-studio:img:stream")
        self.assertEqual(message["fields"]["publisher_username"], "redis_kgf_writer")
        meta = json.loads(message["fields"]["meta"])
        self.assertEqual(meta["tenant_id"], "kgf-studio")
        self.assertEqual(meta["tenantId"], "kgf-studio")
        self.assertEqual(meta["agent_id"], "full_screen_cinemas_ground")
        self.assertEqual(meta["agentId"], "full_screen_cinemas_ground")
        self.assertEqual(meta["camera_id"], "Gate-cam-02")
        self.assertEqual(meta["cameraId"], "Gate-cam-02")
        self.assertEqual(meta["registry_id"], "full_screen_cinemas_ground-Gate-cam-02")

    def test_publish_once_emits_product_visible_payload_shapes_for_each_stream(self):
        module = load_module()
        publisher = module.TenantPublisher(
            tenant_id="kgf-studio",
            redis_url="rediss://redis_kgf_writer:secret@redis.tailnet.test:16379/0",
            username="redis_kgf_writer",
        )
        camera_targets = module.parse_camera_targets(
            ["kgf-studio=full-screen-cinemas-ground:cam-03"]
        )
        client = FakeRedis()

        module.publish_once(
            client,
            publisher,
            [
                "img:stream",
                "analytics:footfall",
                "analytics:perimeter",
                "analytics:lnpr",
            ],
            "external-ai-loop",
            5,
            camera_targets,
            20000,
            "run-1",
            3,
        )

        by_stream = {
            message["stream"]: json.loads(message["fields"]["meta"])
            for message in client.messages
        }
        occupancy = by_stream["tenant:kgf-studio:img:stream"]
        self.assertEqual(occupancy["kind"], "occupancy")
        self.assertEqual(occupancy["tenant_id"], "kgf-studio")
        self.assertEqual(occupancy["agent_id"], "full-screen-cinemas-ground")
        self.assertEqual(occupancy["camera_id"], "cam-03")
        self.assertIsInstance(occupancy["people_count"], int)
        self.assertGreater(occupancy["video_ts_ms"], 0)

        footfall = by_stream["tenant:kgf-studio:analytics:footfall"]
        self.assertEqual(footfall["kind"], "footfall_data")
        self.assertEqual(footfall["data"][0]["line_entrance_id"], 1)
        self.assertEqual(footfall["data"][0]["name"], "external_loop_entry")
        self.assertIn("in", footfall["data"][0])
        self.assertIn("out", footfall["data"][0])

        perimeter = by_stream["tenant:kgf-studio:analytics:perimeter"]
        self.assertEqual(perimeter["kind"], "perimeter_data")
        self.assertEqual(perimeter["data"][0]["perimeter_id"], 1)
        self.assertEqual(perimeter["data"][0]["name"], "external_loop_zone")
        self.assertIsInstance(perimeter["data"][0]["occupancy"], int)

        lnpr = by_stream["tenant:kgf-studio:analytics:lnpr"]
        self.assertEqual(lnpr["kind"], "lnpr_data")
        self.assertEqual(lnpr["data"][0]["plate_text"], "CAN0003")
        self.assertEqual(lnpr["data"][0]["direction"], "inbound")
        self.assertEqual(lnpr["data"][0]["vehicle_class"], "sedan")

    def test_require_camera_map_fails_when_a_publisher_has_no_registered_camera(self):
        module = load_module()
        publishers = [
            module.TenantPublisher(
                tenant_id="kgf-studio",
                redis_url="rediss://redis_kgf_writer:secret@redis.tailnet.test:16379/0",
                username="redis_kgf_writer",
            ),
            module.TenantPublisher(
                tenant_id="pukalakkatt-builders",
                redis_url="rediss://redis_puk_writer:secret@redis.tailnet.test:16379/0",
                username="redis_puk_writer",
            ),
        ]
        camera_targets = module.parse_camera_targets(
            ["kgf-studio=full_screen_cinemas_ground:Gate-cam-01"]
        )

        with self.assertRaisesRegex(ValueError, "pukalakkatt-builders"):
            module.validate_camera_targets(publishers, camera_targets, True)

    def test_ui_visible_proof_rejects_hostname_check_bypass(self):
        module = load_module()

        with self.assertRaisesRegex(ValueError, "verify the Redis Tailnet hostname"):
            module.validate_hostname_check_policy(True, True)

        module.validate_hostname_check_policy(False, True)


if __name__ == "__main__":
    main()
