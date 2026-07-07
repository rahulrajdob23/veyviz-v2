import importlib.util
import pathlib
import tempfile
import unittest


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "vm-setup" / "render-mediamtx-config.py"


def load_renderer():
    spec = importlib.util.spec_from_file_location("render_mediamtx_config", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class RenderMediaMtxConfigTest(unittest.TestCase):
    def test_renders_kgf_hosts_from_runtime_env_and_excludes_stale_hosts(self):
        renderer = load_renderer()

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            env_path = tmp_path / ".env.vm.runtime"
            output_path = tmp_path / "mediamtx.yml"
            env_path.write_text(
                "\n".join(
                    [
                        "APP_HOST=media.example.test",
                        "WEBRTC_MEDIA_MODE=hybrid",
                        "MEDIA_MTX_WEBRTC_EXTERNAL_HOST=media.example.test",
                        "TURN_EXTERNAL_IP=192.0.2.10",
                        "MEDIA_MTX_WEBRTC_ADDITIONAL_HOSTS=media.example.test,192.0.2.10",
                        "ICE_TURNS=turn:media.example.test:3478?transport=udp,turn:media.example.test:3478?transport=tcp",
                        "TURN_USER=veyviz",
                        "TURN_PASS=secret",
                    ]
                ),
                encoding="utf-8",
            )

            renderer.render_file(env_path, output_path)
            rendered = output_path.read_text(encoding="utf-8")

        self.assertIn("webrtcAllowOrigin: 'https://media.example.test'", rendered)
        self.assertIn("  - 'media.example.test'", rendered)
        self.assertIn("  - '192.0.2.10'", rendered)
        self.assertIn("webrtcLocalUDPAddress: ':8000'", rendered)
        self.assertIn("webrtcICEServers2:", rendered)
        self.assertIn("url: 'turn:media.example.test:3478?transport=tcp'", rendered)
        self.assertNotIn("hub.example.test", rendered)
        self.assertNotIn("app.example.test", rendered)
        self.assertNotIn("192.0.2.11", rendered)

    def test_turn_only_does_not_enable_local_udp(self):
        renderer = load_renderer()
        rendered = renderer.render(
            {
                "APP_HOST": "media.example.test",
                "WEBRTC_MEDIA_MODE": "turn_only",
                "ICE_TURNS": "turn:media.example.test:3478?transport=tcp",
                "TURN_USER": "veyviz",
                "TURN_PASS": "secret",
            }
        )

        self.assertIn("webrtcLocalUDPAddress: ''", rendered)
        self.assertIn("webrtcICEServers2:", rendered)
        self.assertIn("url: 'turn:media.example.test:3478?transport=tcp'", rendered)

    def test_direct_udp_does_not_require_turn_credentials(self):
        renderer = load_renderer()
        rendered = renderer.render(
            {
                "APP_HOST": "media.example.test",
                "WEBRTC_MEDIA_MODE": "direct_udp",
                "MEDIA_MTX_WEBRTC_UDP_PORT": "8010",
            }
        )

        self.assertIn("webrtcLocalUDPAddress: ':8010'", rendered)
        self.assertIn("webrtcICEServers2: []", rendered)

    def test_turn_modes_require_turn_config(self):
        renderer = load_renderer()

        with self.assertRaisesRegex(ValueError, "ICE_TURNS"):
            renderer.render(
                {
                    "APP_HOST": "media.example.test",
                    "WEBRTC_MEDIA_MODE": "turn_only",
                }
            )

    def test_rejects_invalid_webrtc_media_mode(self):
        renderer = load_renderer()

        with self.assertRaisesRegex(ValueError, "WEBRTC_MEDIA_MODE"):
            renderer.render(
                {
                    "APP_HOST": "media.example.test",
                    "WEBRTC_MEDIA_MODE": "public_garbage",
                }
            )

    def test_requires_app_host(self):
        renderer = load_renderer()

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            env_path = tmp_path / ".env.vm.runtime"
            output_path = tmp_path / "mediamtx.yml"
            env_path.write_text("TURN_EXTERNAL_IP=192.0.2.10\n", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "APP_HOST"):
                renderer.render_file(env_path, output_path)


if __name__ == "__main__":
    unittest.main()
