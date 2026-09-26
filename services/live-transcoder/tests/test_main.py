import json
import sys
import unittest
from pathlib import Path
from subprocess import CompletedProcess, TimeoutExpired
from unittest import mock

import importlib.util


MODULE_PATH = (
    Path(__file__).resolve().parents[1] / "main.py"
)
SPEC = importlib.util.spec_from_file_location("live_transcoder_main", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


def make_settings(**overrides):
    values = {
        "manifest_path": Path("manifest.json"),
        "api_base": "https://api-gateway-core:3443",
        "internal_token": "token",
        "source_rtsp_base": "rtsp://user:source-secret@mediamtx:8554",
        "publish_rtsp_base": "rtsp://mediamtx:8554",
        "ffmpeg_bin": "ffmpeg",
        "ffprobe_bin": "ffprobe",
        "poll_ms": 1000,
        "source_ready_debounce_sec": 2.0,
        "source_missing_confirm_sec": 2.0,
        "source_absence_grace_sec": 15,
        "retry_backoff_sec": 3,
        "probe_timeout_sec": 8.0,
        "probe_retry_attempts": 2,
        "probe_retry_interval_sec": 0.25,
        "http_timeout_sec": 5.0,
        "transcode_preset": "ultrafast",
        "gop_frames": 30,
        "transcode_threads": 2,
        "transcode_crf": 28,
        "transcode_maxrate_kbps": 6000,
        "transcode_bufsize_kbps": 12000,
        "ffmpeg_log_level": "error",
        "stderr_tail_lines": 20,
        "ca_cert_path": "",
        "max_workers": 2,
        "video_filter": "scale=1280:-2,fps=15",
        "restart_budget_count": 2,
        "restart_budget_window_sec": 60.0,
        "circuit_breaker_sec": 120.0,
    }
    values.update(overrides)
    return MODULE.Settings(**values)


class LiveTranscoderTests(unittest.TestCase):
    def test_build_publish_url_embeds_jwt_query(self):
        url = MODULE.build_publish_url(
            "rtsp://mediamtx:8554",
            "agents/a1/cam-1/hd_hevc",
            "jwt.token.value",
        )
        self.assertEqual(
            url,
            "rtsp://mediamtx:8554/agents/a1/cam-1/hd_hevc?jwt=jwt.token.value",
        )

    def test_build_read_url_embeds_jwt_query(self):
        url = MODULE.build_read_url(
            "rtsp://mediamtx:8554",
            "agents/a1/cam-1/sd",
            "jwt.read.value",
        )
        self.assertEqual(
            url,
            "rtsp://mediamtx:8554/agents/a1/cam-1/sd?jwt=jwt.read.value",
        )

    def test_sanitize_log_line_redacts_publish_jwt(self):
        sanitized = MODULE.sanitize_log_line(
            "failed to publish rtsp://mediamtx:8554/agents/a1/cam-1/hd_hevc?jwt=secret-token"
        )
        self.assertNotIn("secret-token", sanitized)
        self.assertIn("jwt=[REDACTED]", sanitized)

    def test_sanitize_log_line_redacts_rtsp_userinfo(self):
        sanitized = MODULE.sanitize_log_line(
            "opening rtsp://camera-user:camera-password@10.0.0.5:8554/live?jwt=secret-token"
        )
        self.assertNotIn("camera-user", sanitized)
        self.assertNotIn("camera-password", sanitized)
        self.assertNotIn("secret-token", sanitized)
        self.assertIn("rtsp://[REDACTED]@10.0.0.5:8554/live?jwt=[REDACTED]", sanitized)

    def test_load_manifest_filters_invalid_entries(self):
        manifest_path = Path("ignored.json")
        payload = json.dumps(
            [
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-1",
                    "sourcePath": "tenants/demo/agents/a1/cam-1/hd_source",
                    "targetPath": "tenants/demo/agents/a1/cam-1/hd_hevc",
                },
                {"tenantId": "demo", "agentId": "a1"},
            ]
        )
        with mock.patch.object(Path, "exists", return_value=True), mock.patch.object(
            Path, "read_text", return_value=payload
        ):
            manifest = MODULE.load_manifest(manifest_path)
        self.assertEqual(
            list(manifest.keys()),
            ["tenants/demo/agents/a1/cam-1/hd_source"],
        )

    def test_load_manifest_rejects_tenantless_stream_paths(self):
        manifest_path = Path("ignored.json")
        payload = json.dumps(
            [
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-1",
                    "sourcePath": "agents/a1/cam-1/hd_source",
                    "targetPath": "agents/a1/cam-1/hd_hevc",
                }
            ]
        )
        with mock.patch.object(Path, "exists", return_value=True), mock.patch.object(
            Path, "read_text", return_value=payload
        ):
            manifest = MODULE.load_manifest(manifest_path)
        self.assertEqual(manifest, {})

    def test_load_manifest_rejects_non_viewer_hd_routes(self):
        manifest_path = Path("ignored.json")
        payload = json.dumps(
            [
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-1",
                    "sourcePath": "tenants/demo/agents/a1/cam-1/hd_ai",
                    "targetPath": "tenants/demo/agents/a1/cam-1/hd_hevc",
                },
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-2",
                    "sourcePath": "tenants/demo/agents/a1/cam-2/hd_source",
                    "targetPath": "tenants/demo/agents/a1/cam-2/hd_ai",
                },
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-3",
                    "sourcePath": "tenants/demo/agents/a1/cam-3/hd_source",
                    "targetPath": "tenants/demo/agents/a1/cam-3/hd_hevc",
                },
            ]
        )
        with mock.patch.object(Path, "exists", return_value=True), mock.patch.object(
            Path, "read_text", return_value=payload
        ):
            manifest = MODULE.load_manifest(manifest_path)
        self.assertEqual(
            list(manifest.keys()),
            ["tenants/demo/agents/a1/cam-3/hd_source"],
        )

    def test_load_manifest_accepts_demand_sd_h264_routes(self):
        manifest_path = Path("ignored.json")
        payload = json.dumps(
            [
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-1",
                    "sourcePath": "tenants/demo/agents/a1/cam-1/sd",
                    "targetPath": "tenants/demo/agents/a1/cam-1/sd_h264",
                },
                {
                    "tenantId": "demo",
                    "agentId": "a1",
                    "cameraId": "cam-2",
                    "sourcePath": "tenants/demo/agents/a1/cam-2/sd",
                    "targetPath": "tenants/demo/agents/a1/cam-2/hd_hevc",
                },
            ]
        )
        with mock.patch.object(Path, "exists", return_value=True), mock.patch.object(
            Path, "read_text", return_value=payload
        ):
            manifest = MODULE.load_manifest(manifest_path)
        self.assertEqual(list(manifest.keys()), ["tenants/demo/agents/a1/cam-1/sd"])
        self.assertEqual(
            manifest["tenants/demo/agents/a1/cam-1/sd"].target_path,
            "tenants/demo/agents/a1/cam-1/sd_h264",
        )

    def test_is_browser_safe_h264_requires_yuv420p(self):
        self.assertTrue(
            MODULE.is_browser_safe_h264(
                {"codec_name": "h264", "pix_fmt": "yuv420p"}
            )
        )
        self.assertFalse(
            MODULE.is_browser_safe_h264(
                {"codec_name": "hevc", "pix_fmt": "yuv420p"}
            )
        )
        self.assertFalse(
            MODULE.is_browser_safe_h264(
                {"codec_name": "h264", "pix_fmt": "yuvj420p"}
            )
        )

    def test_transcode_decision_from_tracks_avoids_probe_for_known_video_tracks(self):
        self.assertEqual(
            MODULE.transcode_decision_from_tracks(["H265"]),
            (True, {"codec_name": "hevc", "pix_fmt": "track_hint"}),
        )
        self.assertEqual(
            MODULE.transcode_decision_from_tracks(["H264"]),
            (True, {"codec_name": "h264", "pix_fmt": "track_hint"}),
        )
        self.assertIsNone(MODULE.transcode_decision_from_tracks(["MPEG4"]))

    def test_source_state_reads_tracks_by_path(self):
        settings = make_settings()
        api = MODULE.ApiClient(settings)
        payload = {
            "data": {
                "readyPaths": ["agents/a1/cam-1/sd"],
                "demandPaths": ["agents/a1/cam-1/sd"],
                "tracksByPath": {"agents/a1/cam-1/sd": ["H265"]},
            }
        }

        with mock.patch.object(api, "_post_json", return_value=payload):
            state = api.source_state(
                [
                    MODULE.CameraEntry(
                        tenant_id="demo",
                        agent_id="a1",
                        camera_id="cam-1",
                        source_path="agents/a1/cam-1/sd",
                        target_path="agents/a1/cam-1/sd_h264",
                    )
                ]
            )

        self.assertEqual(state.tracks_by_path["agents/a1/cam-1/sd"], ["H265"])

    def test_probe_source_with_retry_retries_after_timeout(self):
        settings = MODULE.Settings(
            manifest_path=Path("manifest.json"),
            api_base="https://api-gateway-core:3443",
            internal_token="token",
            source_rtsp_base="rtsp://mediamtx:8554",
            publish_rtsp_base="rtsp://mediamtx:8554",
            ffmpeg_bin="ffmpeg",
            ffprobe_bin="ffprobe",
            poll_ms=1000,
            source_ready_debounce_sec=2.0,
            source_missing_confirm_sec=2.0,
            source_absence_grace_sec=15,
            retry_backoff_sec=3,
            probe_timeout_sec=8.0,
            probe_retry_attempts=2,
            probe_retry_interval_sec=0.25,
            http_timeout_sec=5.0,
            transcode_preset="veryfast",
            gop_frames=30,
            transcode_threads=2,
            transcode_crf=28,
            transcode_maxrate_kbps=6000,
            transcode_bufsize_kbps=12000,
            ffmpeg_log_level="error",
            stderr_tail_lines=20,
            ca_cert_path="",
        )
        probe_result = {"streams": [{"codec_name": "hevc", "pix_fmt": "yuv420p"}]}
        first_failure = TimeoutExpired(cmd=["ffprobe"], timeout=8.0)
        second_success = CompletedProcess(
            args=["ffprobe"],
            returncode=0,
            stdout=json.dumps(probe_result),
            stderr="",
        )

        with mock.patch.object(
            MODULE.subprocess,
            "run",
            side_effect=[first_failure, second_success],
        ) as run_mock, mock.patch.object(MODULE.time, "sleep") as sleep_mock:
            result = MODULE.probe_source_with_retry(
                settings,
                "rtsp://mediamtx:8554/agents/a1/cam-1/hd_source",
            )

        self.assertEqual(result["codec_name"], "hevc")
        self.assertEqual(result["pix_fmt"], "yuv420p")
        self.assertEqual(run_mock.call_count, 2)
        sleep_mock.assert_called_once_with(0.25)

    def test_worker_reap_marks_clean_source_drop_as_expected(self):
        entry = MODULE.CameraEntry(
            tenant_id="demo",
            agent_id="a1",
            camera_id="cam-1",
            source_path="agents/a1/cam-1/hd_source",
            target_path="agents/a1/cam-1/hd_hevc",
        )
        worker = MODULE.WorkerState(entry)
        worker.process = mock.Mock()
        worker.process.poll.return_value = 0
        worker.missing_since = 10.0
        settings = MODULE.Settings(
            manifest_path=Path("manifest.json"),
            api_base="https://api-gateway-core:3443",
            internal_token="token",
            source_rtsp_base="rtsp://mediamtx:8554",
            publish_rtsp_base="rtsp://mediamtx:8554",
            ffmpeg_bin="ffmpeg",
            ffprobe_bin="ffprobe",
            poll_ms=1000,
            source_ready_debounce_sec=2.0,
            source_missing_confirm_sec=2.0,
            source_absence_grace_sec=15,
            retry_backoff_sec=3,
            probe_timeout_sec=8.0,
            probe_retry_attempts=2,
            probe_retry_interval_sec=0.25,
            http_timeout_sec=5.0,
            transcode_preset="veryfast",
            gop_frames=30,
            transcode_threads=2,
            transcode_crf=28,
            transcode_maxrate_kbps=6000,
            transcode_bufsize_kbps=12000,
            ffmpeg_log_level="error",
            stderr_tail_lines=20,
            ca_cert_path="",
        )

        with mock.patch.object(MODULE, "log_event") as log_mock:
            worker.reap(settings, 20.0)

        _, payload = log_mock.call_args
        self.assertEqual(payload["exitReason"], "source_not_ready")
        self.assertTrue(payload["expected"])
        self.assertEqual(worker.next_retry_at, 23.0)

    def test_build_ffmpeg_command_uses_low_latency_transcode_defaults(self):
        settings = MODULE.Settings(
            manifest_path=Path("manifest.json"),
            api_base="https://api-gateway-core:3443",
            internal_token="token",
            source_rtsp_base="rtsp://mediamtx:8554",
            publish_rtsp_base="rtsp://mediamtx:8554",
            ffmpeg_bin="ffmpeg",
            ffprobe_bin="ffprobe",
            poll_ms=1000,
            source_ready_debounce_sec=2.0,
            source_missing_confirm_sec=2.0,
            source_absence_grace_sec=15,
            retry_backoff_sec=3,
            probe_timeout_sec=8.0,
            probe_retry_attempts=2,
            probe_retry_interval_sec=0.25,
            http_timeout_sec=5.0,
            transcode_preset="ultrafast",
            gop_frames=30,
            transcode_threads=2,
            transcode_crf=28,
            transcode_maxrate_kbps=6000,
            transcode_bufsize_kbps=12000,
            ffmpeg_log_level="error",
            stderr_tail_lines=20,
            ca_cert_path="",
        )

        command = MODULE.build_ffmpeg_command(
            settings,
            "rtsp://mediamtx:8554/agents/a1/cam-1/hd_source",
            "rtsp://mediamtx:8554/agents/a1/cam-1/hd_hevc?jwt=token",
            transcode=True,
        )

        self.assertIn("-threads", command)
        self.assertIn("2", command)
        self.assertIn("-crf", command)
        self.assertIn("28", command)
        self.assertIn("-maxrate", command)
        self.assertIn("6000k", command)
        self.assertIn("-bufsize", command)
        self.assertIn("12000k", command)
        self.assertIn("-x264-params", command)
        self.assertIn("-err_detect", command)
        self.assertIn("ignore_err", command)
        self.assertIn("-max_error_rate", command)
        self.assertIn("1.0", command)
        self.assertLess(command.index("-err_detect"), command.index("-i"))
        self.assertIn(
            "rc-lookahead=0:sync-lookahead=0:scenecut=0:repeat-headers=1",
            command,
        )

    def test_build_ffmpeg_command_includes_configured_video_filter(self):
        settings = make_settings(video_filter="scale=1280:-2,fps=12")

        command = MODULE.build_ffmpeg_command(
            settings,
            "rtsp://mediamtx:8554/agents/a1/cam-1/hd_source",
            "rtsp://mediamtx:8554/agents/a1/cam-1/hd_hevc?jwt=token",
            transcode=True,
        )

        self.assertIn("-vf", command)
        self.assertIn("scale=1280:-2,fps=12", command)
        self.assertIn("-profile:v", command)
        self.assertIn("baseline", command)

    def test_build_ffmpeg_command_applies_sd_h264_resource_profile(self):
        settings = make_settings(
            video_filter="",
            sd_h264_target_fps=8,
            sd_h264_max_width=640,
        )

        command = MODULE.build_ffmpeg_command(
            settings,
            "rtsp://mediamtx:8554/agents/a1/cam-1/sd",
            "rtsp://mediamtx:8554/agents/a1/cam-1/sd_h264?jwt=token",
            transcode=True,
            target_path="agents/a1/cam-1/sd_h264",
        )

        self.assertIn("-vf", command)
        self.assertIn("fps=8,scale=w='min(iw,640)':h=-2", command)

    def test_ready_with_no_viewer_hd_demand_does_not_start_worker(self):
        settings = make_settings()
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-1",
                source_path="agents/a1/cam-1/hd_source",
                target_path="agents/a1/cam-1/hd_hevc",
            )
        )
        worker.ready_since = 1.0
        state = MODULE.SourceState(
            ready_paths={"agents/a1/cam-1/hd_source"},
            demand_paths=set(),
            tracks_by_path={},
            control_unavailable=False,
        )

        self.assertFalse(
            MODULE.should_start_worker(
                "agents/a1/cam-1/hd_source",
                worker,
                state,
                settings,
                active_worker_count=0,
                now=5.0,
            )
        )

    def test_ready_with_viewer_hd_demand_starts_worker(self):
        settings = make_settings()
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-1",
                source_path="agents/a1/cam-1/hd_source",
                target_path="agents/a1/cam-1/hd_hevc",
            )
        )
        worker.ready_since = 1.0
        state = MODULE.SourceState(
            ready_paths={"agents/a1/cam-1/hd_source"},
            demand_paths={"agents/a1/cam-1/hd_source"},
            tracks_by_path={},
            control_unavailable=False,
        )

        self.assertTrue(
            MODULE.should_start_worker(
                "agents/a1/cam-1/hd_source",
                worker,
                state,
                settings,
                active_worker_count=0,
                now=5.0,
            )
        )

    def test_worker_start_probe_is_not_blocked_by_generic_worker_count(self):
        settings = make_settings(max_workers=1)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-2",
                source_path="agents/a1/cam-2/hd_source",
                target_path="agents/a1/cam-2/hd_hevc",
            )
        )
        worker.ready_since = 1.0
        state = MODULE.SourceState(
            ready_paths={"agents/a1/cam-2/hd_source"},
            demand_paths={"agents/a1/cam-2/hd_source"},
            tracks_by_path={},
            control_unavailable=False,
        )

        self.assertTrue(
            MODULE.should_start_worker(
                "agents/a1/cam-2/hd_source",
                worker,
                state,
                settings,
                active_worker_count=1,
                now=5.0,
            )
        )

    def test_running_transcode_worker_count_ignores_passthrough_workers(self):
        passthrough = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="copy",
                source_path="agents/a1/copy/hd_source",
                target_path="agents/a1/copy/hd_hevc",
            )
        )
        passthrough.process = mock.Mock()
        passthrough.process.poll.return_value = None
        passthrough.current_transcode = False

        transcoding = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="transcode",
                source_path="agents/a1/transcode/hd_source",
                target_path="agents/a1/transcode/hd_hevc",
            )
        )
        transcoding.process = mock.Mock()
        transcoding.process.poll.return_value = None
        transcoding.current_transcode = True

        self.assertEqual(
            MODULE.running_transcode_worker_count(
                {"copy": passthrough, "transcode": transcoding}
            ),
            1,
        )

    def test_transcode_capacity_defers_hevc_worker_start(self):
        settings = make_settings(max_workers=1)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="hevc",
                source_path="agents/a1/hevc/hd_source",
                target_path="agents/a1/hevc/hd_hevc",
            )
        )
        api = mock.Mock()
        api.read_ticket.return_value = {
            "token": "read-token",
            "path": "agents/a1/hevc/hd_source",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        api.publish_ticket.return_value = {
            "token": "token",
            "path": "agents/a1/hevc/hd_hevc",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }

        with mock.patch.object(
            MODULE,
            "probe_source_with_retry",
            return_value={"codec_name": "hevc", "pix_fmt": "yuv420p"},
        ), mock.patch.object(MODULE.subprocess, "Popen") as popen_mock:
            worker.ensure_started(
                settings,
                api,
                now=10.0,
                active_transcode_worker_count=settings.max_workers,
                active_passthrough_worker_count=0,
            )

        self.assertFalse(popen_mock.called)
        self.assertGreater(worker.next_retry_at, 10.0)

    def test_passthrough_worker_starts_when_transcode_capacity_is_full(self):
        settings = make_settings(max_workers=1)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="h264",
                source_path="agents/a1/h264/hd_source",
                target_path="agents/a1/h264/hd_hevc",
            )
        )
        api = mock.Mock()
        api.read_ticket.return_value = {
            "token": "read-token",
            "path": "agents/a1/h264/hd_source",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        api.publish_ticket.return_value = {
            "token": "token",
            "path": "agents/a1/h264/hd_hevc",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        process = mock.Mock()
        process.pid = 123
        process.stderr = None
        process.poll.return_value = None

        with mock.patch.object(
            MODULE,
            "probe_source_with_retry",
            return_value={"codec_name": "h264", "pix_fmt": "yuv420p"},
        ), mock.patch.object(MODULE.subprocess, "Popen", return_value=process) as popen_mock:
            worker.ensure_started(
                settings,
                api,
                now=10.0,
                active_transcode_worker_count=settings.max_workers,
                active_passthrough_worker_count=0,
            )

        self.assertTrue(popen_mock.called)
        self.assertFalse(worker.current_transcode)

    def test_worker_start_uses_track_hint_without_ffprobe(self):
        settings = make_settings(max_workers=6, sd_h264_max_active_transcodes=6)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-1",
                source_path="agents/a1/cam-1/sd",
                target_path="agents/a1/cam-1/sd_h264",
            )
        )
        api = mock.Mock()
        api.read_ticket.return_value = {
            "token": "read-token",
            "path": "agents/a1/cam-1/sd",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        api.publish_ticket.return_value = {
            "token": "token",
            "path": "agents/a1/cam-1/sd_h264",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        process = mock.Mock()
        process.pid = 123
        process.stderr = None
        process.poll.return_value = None

        with mock.patch.object(
            MODULE, "probe_source_with_retry"
        ) as probe_mock, mock.patch.object(
            MODULE.subprocess, "Popen", return_value=process
        ) as popen_mock:
            worker.ensure_started(
                settings,
                api,
                now=10.0,
                source_tracks=["H265"],
                active_transcode_worker_count=0,
                active_passthrough_worker_count=0,
            )

        self.assertFalse(probe_mock.called)
        self.assertTrue(popen_mock.called)
        self.assertTrue(worker.current_transcode)
        self.assertIn(
            "rtsp://user:source-secret@mediamtx:8554/agents/a1/cam-1/sd?jwt=read-token",
            popen_mock.call_args.args[0],
        )

    def test_worker_start_requests_read_ticket_for_source_path(self):
        settings = make_settings(max_workers=6, sd_h264_max_active_transcodes=6)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-1",
                source_path="agents/a1/cam-1/sd",
                target_path="agents/a1/cam-1/sd_h264",
            )
        )
        api = mock.Mock()
        api.read_ticket.return_value = {
            "token": "read-token",
            "path": "agents/a1/cam-1/sd",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        api.publish_ticket.return_value = {
            "token": "publish-token",
            "path": "agents/a1/cam-1/sd_h264",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        process = mock.Mock()
        process.pid = 123
        process.stderr = None
        process.poll.return_value = None

        with mock.patch.object(
            MODULE, "probe_source_with_retry"
        ) as probe_mock, mock.patch.object(
            MODULE.subprocess, "Popen", return_value=process
        ) as popen_mock:
            worker.ensure_started(
                settings,
                api,
                now=10.0,
                source_tracks=["H265"],
                active_transcode_worker_count=0,
                active_passthrough_worker_count=0,
            )

        api.read_ticket.assert_called_once_with(worker.entry)
        self.assertFalse(probe_mock.called)
        command = popen_mock.call_args.args[0]
        self.assertIn(
            "rtsp://user:source-secret@mediamtx:8554/agents/a1/cam-1/sd?jwt=read-token",
            command,
        )
        self.assertIn(
            "rtsp://mediamtx:8554/agents/a1/cam-1/sd_h264?jwt=publish-token",
            command,
        )

    def test_worker_start_transcodes_h264_track_hint_without_a_probe(self):
        settings = make_settings(max_workers=6, sd_h264_max_active_transcodes=6)
        worker = MODULE.WorkerState(
            MODULE.CameraEntry(
                tenant_id="demo",
                agent_id="a1",
                camera_id="cam-1",
                source_path="agents/a1/cam-1/sd",
                target_path="agents/a1/cam-1/sd_h264",
            )
        )
        api = mock.Mock()
        api.read_ticket.return_value = {
            "token": "read-token",
            "path": "agents/a1/cam-1/sd",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        api.publish_ticket.return_value = {
            "token": "token",
            "path": "agents/a1/cam-1/sd_h264",
            "expiresAt": "2026-05-04T12:00:00.000Z",
        }
        process = mock.Mock()
        process.pid = 123
        process.stderr = None
        process.poll.return_value = None

        with mock.patch.object(
            MODULE,
            "probe_source_with_retry",
        ) as probe_mock, mock.patch.object(
            MODULE.subprocess, "Popen", return_value=process
        ) as popen_mock:
            worker.ensure_started(
                settings,
                api,
                now=10.0,
                source_tracks=["H264"],
                active_transcode_worker_count=0,
                active_passthrough_worker_count=0,
            )

        self.assertFalse(probe_mock.called)
        self.assertTrue(popen_mock.called)
        self.assertTrue(worker.current_transcode)

    def test_auto_sd_h264_capacity_uses_worker_profile(self):
        with mock.patch.dict(
            MODULE.os.environ,
            {
                "LIVE_TRANSCODER_MAX_WORKERS": "6",
                "SD_H264_MAX_ACTIVE_TRANSCODES": "auto",
            },
            clear=True,
        ):
            settings = MODULE.Settings.load()

        self.assertEqual(settings.max_workers, 6)
        self.assertEqual(settings.sd_h264_max_active_transcodes, 6)

    def test_unexpected_clean_exits_open_circuit_breaker(self):
        settings = make_settings(restart_budget_count=2, circuit_breaker_sec=90.0)
        entry = MODULE.CameraEntry(
            tenant_id="demo",
            agent_id="a1",
            camera_id="cam-1",
            source_path="agents/a1/cam-1/hd_source",
            target_path="agents/a1/cam-1/hd_hevc",
        )
        worker = MODULE.WorkerState(entry)

        for now in (10.0, 20.0):
            worker.process = mock.Mock()
            worker.process.poll.return_value = 0
            worker.reap(settings, now)

        self.assertGreaterEqual(worker.circuit_open_until, 110.0)

    def test_post_json_wraps_socket_timeout_as_runtime_error(self):
        settings = make_settings()
        api = MODULE.ApiClient(settings)
        with mock.patch.object(MODULE.urllib.request, "urlopen", side_effect=TimeoutError):
            with self.assertRaises(RuntimeError) as ctx:
                api._post_json("/api/internal/live-transcoder/ready-sources", {"paths": []})

        self.assertIn("unavailable", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
