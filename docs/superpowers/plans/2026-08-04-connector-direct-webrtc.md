> **SUPERSEDED — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the connector no longer takes its ICE servers from a free-form
> `direct_feed_ice_servers` setting — viewer media endpoints arrive in connector manifest V3
> (`viewerIce.stunUrls`, `viewerIce.turnCredentialEndpoint`), which refuses to guess any media
> endpoint from the app hostname and fails the build on a wrong-environment hostname.
> Kept as history. Do not implement from this plan.

# Connector Direct WebRTC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a phone play live video straight from the connector over WebRTC, authorised per session by the hub, so the majority of viewing stops crossing our paid relay.

**Architecture:** The connector already runs two MediaMTX surfaces. One is loopback-only (`local_relay.py`) and must stay that way. The other is the tailnet-facing _direct feed_ on port 8555, whose every read is authorised by a loopback hook (`stream_auth.py`) against a hub-signed JWT ticket, with a session enforcer that kicks readers whose authorisation was withdrawn. This plan adds WebRTC as a second protocol on that same direct-feed surface, reusing the same ticket check and extending the enforcer to see WebRTC sessions.

**Tech Stack:** Python 3.14, MediaMTX, `cryptography` (RSA JWKS verification), pytest with `pytest-subtests`.

**Target repository:** `E:/Quadbridge/Veyviz/connector_sd_on_demand`, branch `sd_on_demand`. Not the Windows repo, not `optimized_connector_with_sink`.

## Global Constraints

- Run tests with `PYTHONPATH=src python -m pytest tests -q` from the repo root. Baseline before this plan: **306 passed, 6 skipped, 26 subtests passed**. The 6 skips are pre-existing Windows-host platform skips (`cryptography` absent, POSIX mode bits) and must stay at 6.
- `local_relay.py` is **loopback-only by design**. `LocalRelayConfig.validate()` raises unless `is_loopback_host(bind_host)`. Do not widen that bind, and do not enable any protocol on it. Its own comments record why: MediaMTX binds RTMP, HLS, WebRTC and SRT to the wildcard by default, so every unpinned protocol exposes every relayed camera to the customer LAN and the tailnet.
- Every new listener must be pinned to an explicit bind address. Never leave a MediaMTX protocol at its default address.
- Generated MediaMTX configs embed camera RTSP credentials. Write them with `_write_private_config()` so they land 0600 under a 0750 directory. Never widen those modes.
- Deny reasons are logged; ticket contents are never logged. Follow the existing `_log_deny` pattern.
- No transcoding is added anywhere by this plan. The target hardware includes the Raspberry Pi 3B+, which cannot transcode.
- Commit after every task. Do not use `git add -A`.

---

### Task 1: Protect Linux line endings

The repo has no `.gitattributes`. Git warns that `linux/prepare-tailscale-dns.sh` and `linux/veyviz-connector-network.service` will be converted to CRLF the next time it touches them on a Windows checkout. `build.py` packages those files straight from the working tree, so a fresh Windows clone would ship a bundle whose shell script starts `#!/bin/bash\r` and fails on a Pi with `bad interpreter`. The files are LF on disk today; this task stops that from silently changing.

**Files:**

- Create: `.gitattributes`
- Test: `tests/test_line_endings.py`

**Interfaces:**

- Consumes: nothing.
- Produces: nothing other tasks import. This is a repository hygiene guard.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_line_endings.py
"""Linux shell scripts and systemd units must ship LF.

build.py packages these files byte-for-byte from the working tree. A CRLF
shell script fails on a Raspberry Pi with "bad interpreter", and a CRLF
systemd unit is silently ignored. Git on Windows will rewrite them unless
.gitattributes pins them, so the guard is the pin plus this test.
"""

from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]

LF_ONLY_FILES = [
    "linux/prepare-tailscale-dns.sh",
    "linux/veyviz-connector-network.service",
    "linux/install.sh",
]


def test_gitattributes_pins_linux_text_files():
    attributes = REPO_ROOT / ".gitattributes"
    assert attributes.exists(), ".gitattributes must exist to pin LF endings"
    text = attributes.read_text(encoding="utf-8")
    assert "*.sh text eol=lf" in text
    assert "*.service text eol=lf" in text


@pytest.mark.parametrize("relative_path", LF_ONLY_FILES)
def test_linux_files_have_no_crlf(relative_path):
    target = REPO_ROOT / relative_path
    if not target.exists():
        pytest.skip(f"{relative_path} is not present in this checkout")
    raw = target.read_bytes()
    assert raw.count(b"\r\n") == 0, f"{relative_path} contains CRLF line endings"
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `PYTHONPATH=src python -m pytest tests/test_line_endings.py -v`
Expected: FAIL on `test_gitattributes_pins_linux_text_files` with `AssertionError: .gitattributes must exist to pin LF endings`.

- [ ] **Step 3: Create `.gitattributes`**

```gitattributes
# Linux shell scripts and systemd units are packaged byte-for-byte into the
# release bundle by build.py. A CRLF script fails on a Raspberry Pi with
# "bad interpreter" and a CRLF unit file is silently ignored by systemd, so
# these must stay LF even when checked out on Windows.
*.sh text eol=lf
*.service text eol=lf

# Python is LF everywhere so a Windows checkout cannot produce a diff that is
# nothing but line endings.
*.py text eol=lf

# Release bundles are binary and must never be line-ending converted.
*.tar.gz binary
*.zip binary
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `PYTHONPATH=src python -m pytest tests/test_line_endings.py -v`
Expected: PASS, 4 tests (1 gitattributes + 3 parametrised, any missing file skipped).

- [ ] **Step 5: Run the whole suite to confirm nothing regressed**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `310 passed, 6 skipped, 26 subtests passed` (306 + 4 new).

- [ ] **Step 6: Commit**

```bash
git add .gitattributes tests/test_line_endings.py
git commit -m "fix: pin Linux scripts to LF so a Windows clone cannot ship a broken bundle"
```

---

### Task 2: Add direct-feed WebRTC configuration

Add the settings the WebRTC listener needs. They follow the existing `direct_feed_*` family in `config.py` exactly: a port, a bind address, and the ICE servers the hub supplies. WebRTC is **off unless a bind address is configured**, so an operator who upgrades without configuring anything gets today's behaviour.

**Files:**

- Modify: `src/connector_enterprise/config.py` (the `direct_feed_*` block near line 275, and the loader near line 778)
- Test: `tests/test_config.py`

**Interfaces:**

- Consumes: `get_env_int`, `get_env_str` from `config.py`.
- Produces: four settings other tasks read — `direct_feed_webrtc_port: int` (default `8558`), `direct_feed_webrtc_bind_host: str` (default `""`, meaning disabled), `direct_feed_webrtc_udp_port: int` (default `8559`), `direct_feed_ice_servers: str` (default `""`, a comma-separated list of STUN/TURN URLs).

- [ ] **Step 1: Write the failing test**

```python
# append to tests/test_config.py

def test_direct_feed_webrtc_defaults_to_disabled(monkeypatch):
    """WebRTC must stay off until an operator names a bind address.

    An upgrade that silently starts listening on a new port is exactly the
    kind of change that turns a routine deploy into an exposure.
    """
    for name in (
        "DIRECT_FEED_WEBRTC_BIND_HOST",
        "DIRECT_FEED_WEBRTC_PORT",
        "DIRECT_FEED_WEBRTC_UDP_PORT",
        "DIRECT_FEED_ICE_SERVERS",
    ):
        monkeypatch.delenv(name, raising=False)

    settings = load_settings()

    assert settings.direct_feed_webrtc_bind_host == ""
    assert settings.direct_feed_webrtc_port == 8558
    assert settings.direct_feed_webrtc_udp_port == 8559
    assert settings.direct_feed_ice_servers == ""


def test_direct_feed_webrtc_reads_its_environment(monkeypatch):
    monkeypatch.setenv("DIRECT_FEED_WEBRTC_BIND_HOST", "100.64.0.5")
    monkeypatch.setenv("DIRECT_FEED_WEBRTC_PORT", "9558")
    monkeypatch.setenv("DIRECT_FEED_WEBRTC_UDP_PORT", "9559")
    monkeypatch.setenv(
        "DIRECT_FEED_ICE_SERVERS", "stun:turn.veyviz.com:3478,turn:turn.veyviz.com:3478"
    )

    settings = load_settings()

    assert settings.direct_feed_webrtc_bind_host == "100.64.0.5"
    assert settings.direct_feed_webrtc_port == 9558
    assert settings.direct_feed_webrtc_udp_port == 9559
    assert settings.direct_feed_ice_servers == (
        "stun:turn.veyviz.com:3478,turn:turn.veyviz.com:3478"
    )
```

If `tests/test_config.py` does not already import `load_settings`, add it to the existing import line at the top of that file rather than adding a second import statement.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `PYTHONPATH=src python -m pytest tests/test_config.py -k direct_feed_webrtc -v`
Expected: FAIL with `AttributeError: 'Settings' object has no attribute 'direct_feed_webrtc_bind_host'`.

- [ ] **Step 3: Add the settings**

In the dataclass, immediately after `direct_feed_api_port: int = 8557`:

```python
    # WebRTC on the direct feed is off until an operator names a bind address.
    # An empty host means "do not listen", so an upgrade never opens a port on
    # its own. The address is expected to be the connector's tailnet address:
    # binding the wildcard would publish every camera to the customer LAN.
    direct_feed_webrtc_bind_host: str = ""
    direct_feed_webrtc_port: int = 8558
    direct_feed_webrtc_udp_port: int = 8559
    # Comma-separated ICE server URLs supplied by the hub. Empty means host
    # candidates only, which is correct on a tailnet where both ends already
    # have routable addresses.
    direct_feed_ice_servers: str = ""
```

In the loader, immediately after the `direct_feed_api_port=get_env_int("DIRECT_FEED_API_PORT", 8557),` line:

```python
        direct_feed_webrtc_bind_host=os.getenv("DIRECT_FEED_WEBRTC_BIND_HOST", "").strip(),
        direct_feed_webrtc_port=get_env_int("DIRECT_FEED_WEBRTC_PORT", 8558),
        direct_feed_webrtc_udp_port=get_env_int("DIRECT_FEED_WEBRTC_UDP_PORT", 8559),
        direct_feed_ice_servers=os.getenv("DIRECT_FEED_ICE_SERVERS", "").strip(),
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `PYTHONPATH=src python -m pytest tests/test_config.py -k direct_feed_webrtc -v`
Expected: PASS, 2 tests.

- [ ] **Step 5: Run the whole suite**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `312 passed, 6 skipped, 26 subtests passed`.

- [ ] **Step 6: Commit**

```bash
git add src/connector_enterprise/config.py tests/test_config.py
git commit -m "feat(direct-feed): add WebRTC settings, off unless a bind address is named"
```

---

### Task 3: Teach the session enforcer to see WebRTC readers

`stream_auth.py` withdraws authorisation by kicking live sessions, because MediaMTX calls its auth hook once per session open and never re-evaluates. The measured finding recorded in that module: a reader whose authorisation was revoked mid-stream kept receiving media for the remaining 59.6 seconds of the run.

`_list_rtsp_sessions()` reads only the RTSP session list. **Enabling WebRTC before this task would reintroduce that exact defect for every WebRTC viewer** — the hook would refuse new sessions while existing ones streamed on. This task must land before Task 4.

**Files:**

- Modify: `src/connector_enterprise/stream_auth.py` (`_list_rtsp_sessions` near line 543, `enforce_sessions` near line 486)
- Test: `tests/test_stream_auth.py`

**Interfaces:**

- Consumes: `_mediamtx_get(api_base, path, *, method="GET")` from `stream_auth.py`.
- Produces: `_list_webrtc_sessions(api_base) -> list[tuple[str, str, tuple[str, ...]]]` returning `(conn_id, path, client_identities)` in the same shape `_list_rtsp_sessions` returns, and an `enforce_sessions` that kicks both protocols.

- [ ] **Step 1: Write the failing test**

```python
# append to tests/test_stream_auth.py

def test_enforce_sessions_kicks_webrtc_readers_too(monkeypatch):
    """A revoked WebRTC viewer must be disconnected, not just refused next time.

    MediaMTX calls the auth hook once per session open and never re-evaluates a
    live one. Denying the hook is therefore only half the job: without a kick, a
    viewer whose permission was withdrawn keeps receiving video until they choose
    to stop.
    """
    kicked: list[tuple[str, str]] = []

    def fake_get(api_base, path, *, method="GET"):
        if path == "/v3/rtspsessions/list":
            return {"items": []}
        if path == "/v3/webrtcsessions/list":
            return {
                "items": [
                    {"id": "webrtc-conn-1", "path": "kgf-studio/cam-01/sd", "state": "read"}
                ]
            }
        if path.startswith("/v3/webrtcsessions/kick/"):
            kicked.append((path.rsplit("/", 1)[-1], method))
            return {}
        raise AssertionError(f"unexpected MediaMTX API call: {path}")

    monkeypatch.setattr("connector_enterprise.stream_auth._mediamtx_get", fake_get)

    authorizer = DirectStreamAuthorizer(
        jwks_path=Path("unused-for-this-test.json"),
        issuer="veyviz-hub",
    )
    authorizer.set_grants({})

    result = authorizer.enforce_sessions("http://127.0.0.1:8557")

    assert kicked == [("webrtc-conn-1", "POST")]
    assert result["kicked"] == 1
```

Read the existing tests in `tests/test_stream_auth.py` before writing this one and match how they construct `DirectStreamAuthorizer` — the constructor is at line 163 and its exact keyword arguments must be copied from a neighbouring test rather than guessed.

- [ ] **Step 2: Run the test and watch it fail**

Run: `PYTHONPATH=src python -m pytest tests/test_stream_auth.py -k webrtc -v`
Expected: FAIL with `AssertionError: unexpected MediaMTX API call: /v3/webrtcsessions/list` — the enforcer never asks for WebRTC sessions.

- [ ] **Step 3: Add the WebRTC session listing and fold it into enforcement**

Add beside `_list_rtsp_sessions`:

```python
def _list_webrtc_sessions(api_base: str) -> list[tuple[str, str, tuple[str, ...]]]:
    """List live WebRTC reader sessions in the same shape as the RTSP listing.

    Kept as a separate call rather than a generalised one because the two
    MediaMTX endpoints do not return identical records, and a single clever
    accessor over both is how a field rename becomes a silent no-kick.
    """
    payload = _mediamtx_get(api_base, "/v3/webrtcsessions/list")
    sessions: list[tuple[str, str, tuple[str, ...]]] = []
    for item in (payload or {}).get("items", []) or []:
        conn_id = str(item.get("id") or "").strip()
        path = normalize_path(item.get("path"))
        if not conn_id or not path:
            continue
        # WebRTC sessions report "read" or "publish"; only readers are ours to kick.
        if str(item.get("state") or "").strip().lower() != "read":
            continue
        sessions.append((conn_id, path, ()))
    return sessions
```

In `enforce_sessions`, where the RTSP list is gathered, gather both and remember which protocol each session came from, because the kick endpoints differ:

```python
        rtsp_sessions = [(conn_id, path, ids, "rtsp") for conn_id, path, ids in _list_rtsp_sessions(api_base)]
        webrtc_sessions = [
            (conn_id, path, ids, "webrtc") for conn_id, path, ids in _list_webrtc_sessions(api_base)
        ]
        live_sessions = rtsp_sessions + webrtc_sessions
```

and where a session is kicked, choose the endpoint by protocol:

```python
            kick_path = (
                f"/v3/rtspsessions/kick/{conn_id}"
                if protocol == "rtsp"
                else f"/v3/webrtcsessions/kick/{conn_id}"
            )
            _mediamtx_get(api_base, kick_path, method="POST")
```

Adjust the surrounding loop's unpacking to the four-element tuple. Keep the existing deny-reason logging untouched.

- [ ] **Step 4: Run the test and watch it pass**

Run: `PYTHONPATH=src python -m pytest tests/test_stream_auth.py -k webrtc -v`
Expected: PASS.

- [ ] **Step 5: Mutation-prove the kick**

Temporarily change `_list_webrtc_sessions` to `return []`. Run the test again. It must fail with `assert kicked == [("webrtc-conn-1", "POST")]` receiving `[]`. Restore the function and re-run to green. Record both outputs in the commit message.

- [ ] **Step 6: Run the whole suite**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `313 passed, 6 skipped, 26 subtests passed`.

- [ ] **Step 7: Commit**

```bash
git add src/connector_enterprise/stream_auth.py tests/test_stream_auth.py
git commit -m "fix(direct-feed): the session kicker can now see WebRTC readers"
```

---

### Task 4: Serve WebRTC on the direct feed

Now that a revoked WebRTC viewer can be disconnected, enable the protocol. The listener binds the configured address only — never the wildcard — and every read still passes through the same loopback auth hook that guards RTSP today.

**Files:**

- Modify: `src/connector_enterprise/local_relay.py` (add a second config writer; do not change `LocalRelayConfig`)
- Test: `tests/test_direct_feed_config.py` (create)

**Interfaces:**

- Consumes: `_yaml_quote`, `_bracket_host`, `_write_private_config`, `CONFIG_DIR_MODE`, `CONFIG_FILE_MODE` from `local_relay.py`; the four settings from Task 2.
- Produces: `DirectFeedConfig` dataclass with fields `runtime_dir: Path`, `bind_host: str`, `rtsp_port: int`, `auth_port: int`, `api_port: int`, `webrtc_bind_host: str`, `webrtc_port: int`, `webrtc_udp_port: int`, `ice_servers: str`, and a `write() -> Path` method returning the config path.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_direct_feed_config.py
"""The direct-feed MediaMTX config must open exactly one extra door.

local_relay.py records the reason every protocol is pinned: MediaMTX binds
RTMP, HLS, WebRTC and SRT to the wildcard by default, so an unpinned protocol
publishes every camera to the customer LAN and the tailnet.
"""

from pathlib import Path

import pytest

from connector_enterprise.local_relay import DirectFeedConfig


def _write(tmp_path: Path, **overrides) -> str:
    defaults = dict(
        runtime_dir=tmp_path,
        bind_host="100.64.0.5",
        rtsp_port=8555,
        auth_port=8556,
        api_port=8557,
        webrtc_bind_host="100.64.0.5",
        webrtc_port=8558,
        webrtc_udp_port=8559,
        ice_servers="",
    )
    defaults.update(overrides)
    config = DirectFeedConfig(**defaults)
    return config.write().read_text(encoding="utf-8")


def test_webrtc_is_enabled_and_pinned_to_the_configured_address(tmp_path):
    text = _write(tmp_path)
    assert "webrtc: yes" in text
    assert 'webrtcAddress: "100.64.0.5:8558"' in text
    assert 'webrtcLocalUDPAddress: "100.64.0.5:8559"' in text


def test_webrtc_is_absent_when_no_bind_host_is_configured(tmp_path):
    text = _write(tmp_path, webrtc_bind_host="")
    assert "webrtc: no" in text
    assert "webrtcAddress" not in text


def test_every_other_protocol_stays_closed(tmp_path):
    text = _write(tmp_path)
    for line in ("rtmp: no", "hls: no", "srt: no", "playback: no", "metrics: no", "pprof: no"):
        assert line in text


def test_the_wildcard_bind_is_refused(tmp_path):
    """A wildcard WebRTC bind publishes every camera to the customer LAN."""
    with pytest.raises(ValueError, match="must not be a wildcard"):
        _write(tmp_path, webrtc_bind_host="0.0.0.0")


def test_reads_are_authorised_by_the_loopback_hook(tmp_path):
    text = _write(tmp_path)
    assert 'authHTTPAddress: "http://127.0.0.1:8556/auth"' in text


def test_ice_servers_are_emitted_when_supplied(tmp_path):
    text = _write(tmp_path, ice_servers="stun:turn.veyviz.com:3478")
    assert "webrtcICEServers2:" in text
    assert 'url: "stun:turn.veyviz.com:3478"' in text
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `PYTHONPATH=src python -m pytest tests/test_direct_feed_config.py -v`
Expected: FAIL at import with `ImportError: cannot import name 'DirectFeedConfig'`.

- [ ] **Step 3: Add `DirectFeedConfig`**

Append to `local_relay.py`:

```python
WILDCARD_HOSTS = {"0.0.0.0", "::", "[::]", ""}


@dataclass(frozen=True)
class DirectFeedConfig:
    """The tailnet-facing MediaMTX surface.

    Separate from LocalRelayConfig on purpose. That one is loopback-only and its
    validate() enforces it; this one is deliberately reachable, so every setting
    here is a decision about exposure and is pinned explicitly.
    """

    runtime_dir: Path
    bind_host: str
    rtsp_port: int = 8555
    auth_port: int = 8556
    api_port: int = 8557
    webrtc_bind_host: str = ""
    webrtc_port: int = 8558
    webrtc_udp_port: int = 8559
    ice_servers: str = ""
    config_filename: str = "mediamtx-direct.yml"

    @property
    def config_path(self) -> Path:
        return self.runtime_dir / self.config_filename

    def validate(self) -> None:
        if self.bind_host.strip() in WILDCARD_HOSTS:
            raise ValueError("DIRECT_FEED_BIND_HOST must not be a wildcard address")
        if self.webrtc_enabled and self.webrtc_bind_host.strip() in WILDCARD_HOSTS:
            raise ValueError("DIRECT_FEED_WEBRTC_BIND_HOST must not be a wildcard address")

    @property
    def webrtc_enabled(self) -> bool:
        return bool(self.webrtc_bind_host.strip())

    def write(self) -> Path:
        self.validate()
        host = _bracket_host(self.bind_host)
        lines = [
            "# Generated by veyviz connector. Tailnet-facing direct feed.",
            "logLevel: info",
            "logDestinations: [stdout]",
            "rtsp: yes",
            f"rtspAddress: {_yaml_quote(f'{host}:{int(self.rtsp_port)}')}",
            "api: yes",
            f"apiAddress: {_yaml_quote(f'127.0.0.1:{int(self.api_port)}')}",
            # Every read, on every protocol, is authorised here against a
            # hub-signed ticket. An IP only proves a packet arrived; the ticket
            # proves the hub decided, seconds ago, that this named client may
            # read this one camera -- and the hub can stop saying so.
            f"authHTTPAddress: {_yaml_quote(f'http://127.0.0.1:{int(self.auth_port)}/auth')}",
            "rtmp: no",
            "hls: no",
            "srt: no",
            "metrics: no",
            "pprof: no",
            "playback: no",
        ]
        if self.webrtc_enabled:
            webrtc_host = _bracket_host(self.webrtc_bind_host)
            lines.extend(
                [
                    "webrtc: yes",
                    f"webrtcAddress: {_yaml_quote(f'{webrtc_host}:{int(self.webrtc_port)}')}",
                    # Pinned for the same reason as every other address here: the
                    # MediaMTX default is the wildcard.
                    f"webrtcLocalUDPAddress: {_yaml_quote(f'{webrtc_host}:{int(self.webrtc_udp_port)}')}",
                    "webrtcLocalTCPAddress: ''",
                ]
            )
            urls = [entry.strip() for entry in self.ice_servers.split(",") if entry.strip()]
            if urls:
                lines.append("webrtcICEServers2:")
                for url in urls:
                    lines.append(f"  - url: {_yaml_quote(url)}")
        else:
            lines.append("webrtc: no")
        lines.append("")
        return _write_private_config(self.runtime_dir, self.config_path, "\n".join(lines))
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `PYTHONPATH=src python -m pytest tests/test_direct_feed_config.py -v`
Expected: PASS, 6 tests.

- [ ] **Step 5: Confirm the config file is written private**

Run: `PYTHONPATH=src python -m pytest tests/test_direct_feed_config.py -v` and add this assertion to the first test, then re-run:

```python
    if os.name != "nt":
        assert oct(config.config_path.stat().st_mode & 0o777) == "0o600"
```

Import `os` at the top of the test file. On Windows this is skipped by the `os.name` check, matching how the repo already handles POSIX modes.

- [ ] **Step 6: Run the whole suite**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `319 passed, 6 skipped, 26 subtests passed`.

- [ ] **Step 7: Commit**

```bash
git add src/connector_enterprise/local_relay.py tests/test_direct_feed_config.py
git commit -m "feat(direct-feed): serve WebRTC on the tailnet surface, pinned and hook-authorised"
```

---

### Task 5: Stop a relayed viewer stream when its lease expires

The planner already understands a viewer HD lease with an expiry — `StreamIntent.viewer_hd_expires_at_ms` compared against `now_ms`, with `PRIORITY_HD_VIEWER` at 40. This task adds the same treatment for SD so a relayed session cannot run forever, and enforces it at the source rather than trusting the client to stop asking.

**Files:**

- Modify: `src/connector_enterprise/media_topology.py`
- Test: `tests/test_media_topology.py`

**Interfaces:**

- Consumes: `StreamIntent`, `SinkPlan`, `MediaTopologyPlanner` from `media_topology.py`.
- Produces: `StreamIntent.viewer_sd_expires_at_ms: int | None` (default `None`, meaning no expiry), honoured by `MediaTopologyPlanner.decide`.

- [ ] **Step 1: Write the failing test**

```python
# append to tests/test_media_topology.py

def test_sd_stops_when_its_viewer_lease_expires():
    """A relayed SD session is capped at the source.

    An expired lease has to stop the stream where it is produced. Trusting the
    client to stop asking means a closed laptop keeps paying for relay bandwidth.
    """
    planner = MediaTopologyPlanner()
    intent = StreamIntent(
        tenant_id="kgf-studio",
        camera_id="cam-01",
        agent_id="rpi-studio",
        sd_source="rtsp://camera/sd",
        hd_source="rtsp://camera/hd",
        viewer_hd_enabled=False,
        ai_hd_enabled=False,
        sd_enabled=True,
        viewer_sd_expires_at_ms=1_000,
        now_ms=1_001,
    )

    decision = planner.decide(intent)

    sd_sinks = [sink for sink in decision.sinks if sink.variant == "sd"]
    assert len(sd_sinks) == 1
    assert sd_sinks[0].enabled is False
    assert sd_sinks[0].reason == "sd_viewer_lease_expired"


def test_sd_keeps_running_while_its_lease_is_live():
    planner = MediaTopologyPlanner()
    intent = StreamIntent(
        tenant_id="kgf-studio",
        camera_id="cam-01",
        agent_id="rpi-studio",
        sd_source="rtsp://camera/sd",
        hd_source="rtsp://camera/hd",
        viewer_hd_enabled=False,
        ai_hd_enabled=False,
        sd_enabled=True,
        viewer_sd_expires_at_ms=2_000,
        now_ms=1_000,
    )

    decision = planner.decide(intent)

    sd_sinks = [sink for sink in decision.sinks if sink.variant == "sd"]
    assert sd_sinks[0].enabled is True


def test_sd_without_an_expiry_is_unchanged():
    """No expiry means no cap. Direct sessions cost us nothing and stay uncapped."""
    planner = MediaTopologyPlanner()
    intent = StreamIntent(
        tenant_id="kgf-studio",
        camera_id="cam-01",
        agent_id="rpi-studio",
        sd_source="rtsp://camera/sd",
        hd_source="rtsp://camera/hd",
        viewer_hd_enabled=False,
        ai_hd_enabled=False,
        sd_enabled=True,
        now_ms=10_000_000,
    )

    decision = planner.decide(intent)

    sd_sinks = [sink for sink in decision.sinks if sink.variant == "sd"]
    assert sd_sinks[0].enabled is True
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `PYTHONPATH=src python -m pytest tests/test_media_topology.py -k lease -v`
Expected: FAIL with `TypeError: StreamIntent.__init__() got an unexpected keyword argument 'viewer_sd_expires_at_ms'`.

- [ ] **Step 3: Add the field and honour it**

In `StreamIntent`, beside `viewer_hd_expires_at_ms`:

```python
    # None means no cap. Direct sessions cost us nothing, so only the relayed
    # path sets this; an expired lease must stop the stream where it is made,
    # because a client that has stopped listening still costs relay bandwidth.
    viewer_sd_expires_at_ms: int | None = None
```

In `decide`, beside the existing `viewer_expired` computation:

```python
        sd_expired = (
            intent.viewer_sd_expires_at_ms is not None
            and int(intent.viewer_sd_expires_at_ms) <= int(intent.now_ms)
        )
```

and fold it into the SD enablement and reason, replacing the existing `sd_reason` assignment:

```python
        sd_enabled = bool(intent.sd_enabled) and not sd_expired
        sd_reason = (
            "missing_sd_url"
            if not sd_source
            else "sd_viewer_lease_expired"
            if sd_expired
            else ""
            if sd_enabled
            else "sd_not_requested"
        )
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `PYTHONPATH=src python -m pytest tests/test_media_topology.py -k lease -v`
Expected: PASS, 3 tests.

- [ ] **Step 5: Mutation-prove the cap**

Change `sd_expired` to `False` unconditionally. Re-run. `test_sd_stops_when_its_viewer_lease_expires` must fail. Restore and re-run to green. Record both outputs in the commit message.

- [ ] **Step 6: Run the whole suite**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `322 passed, 6 skipped, 26 subtests passed`.

- [ ] **Step 7: Commit**

```bash
git add src/connector_enterprise/media_topology.py tests/test_media_topology.py
git commit -m "feat(topology): an expired SD viewer lease stops the stream at the source"
```

---

### Task 6: Rebuild the bundle and prove it carries the change

`build.py` packages the release tarballs. A change that is not in the bundle reaches no site — that is exactly how the DNS fix sat unshipped through a 36-hour outage. This task makes the new config reach the artifact and proves it.

**Files:**

- Modify: `tests/test_linux_bundle_build.py`
- Modify: `dist/linux-amd64-0.1.0.tar.gz`, `dist/linux-arm64-0.1.0.tar.gz` (regenerated, never hand-edited)

**Interfaces:**

- Consumes: everything from Tasks 2–5.
- Produces: release bundles containing the WebRTC-capable direct feed.

- [ ] **Step 1: Write the failing test**

```python
# append to tests/test_linux_bundle_build.py

def test_bundle_ships_the_direct_feed_webrtc_support():
    """The bundle is the only thing that reaches a site.

    build.py once packaged a fix that was never rebuilt into the tarball, so the
    fix existed in the repo and nowhere else for weeks. This asserts the artifact,
    not the source tree.
    """
    for archive_name in ("linux-amd64-0.1.0.tar.gz", "linux-arm64-0.1.0.tar.gz"):
        archive = REPO_ROOT / "dist" / archive_name
        assert archive.exists(), f"{archive_name} has not been built"
        with tarfile.open(archive, "r:gz") as bundle:
            members = {member.name for member in bundle.getmembers()}
            local_relay = [name for name in members if name.endswith("local_relay.py")]
            assert local_relay, f"{archive_name} does not contain local_relay.py"
            extracted = bundle.extractfile(local_relay[0])
            assert extracted is not None
            source = extracted.read().decode("utf-8")
            assert "class DirectFeedConfig" in source, (
                f"{archive_name} predates the WebRTC direct feed: rerun python build.py"
            )
```

Match the existing file's imports — it already imports `tarfile` and defines `REPO_ROOT`; reuse them rather than redefining.

- [ ] **Step 2: Run the test and watch it fail**

Run: `PYTHONPATH=src python -m pytest tests/test_linux_bundle_build.py -k webrtc -v`
Expected: FAIL with `AssertionError: linux-amd64-0.1.0.tar.gz predates the WebRTC direct feed: rerun python build.py`.

- [ ] **Step 3: Rebuild the bundles**

Run: `python build.py`

Never assemble a tarball by hand. If `build.py` fails, fix `build.py`.

- [ ] **Step 4: Run the test and watch it pass**

Run: `PYTHONPATH=src python -m pytest tests/test_linux_bundle_build.py -k webrtc -v`
Expected: PASS, 1 test.

- [ ] **Step 5: Run the whole suite**

Run: `PYTHONPATH=src python -m pytest tests -q`
Expected: `323 passed, 6 skipped, 26 subtests passed`.

- [ ] **Step 6: Commit**

```bash
git add dist tests/test_linux_bundle_build.py
git commit -m "build: ship the WebRTC direct feed in the release bundle"
```

---

## What this plan deliberately does not do

- **No transcoding anywhere.** Reduced quality comes from the camera's own sub-stream. The Pi 3B+ cannot transcode and nothing here asks it to.
- **No change to `LocalRelayConfig`.** It stays loopback-only.
- **No public exposure.** The direct feed binds the tailnet address. Making the connector reachable from the internet is a separate decision with a different threat model.
- **No Windows port.** `connector-windows-main-merge` is a separate repository that lacks the ticket authoriser entirely; porting is its own effort.

## Verification before handing over

Run all of these and paste the output into the final commit or the handover note:

```bash
PYTHONPATH=src python -m pytest tests -q          # expect 323 passed, 6 skipped, 26 subtests
git status --porcelain                            # expect empty
git log --oneline -6                              # expect the six task commits
```

## Known gap this plan does not close

Nothing here has run on real hardware. The auth hook is exercised against a fake MediaMTX; `nmcli`, `getent`, systemd behaviour and actual WebRTC negotiation between a phone and a Pi have no coverage in this repo and remain unproven until an operator installs the rebuilt bundle on a real site. Say so in any status report rather than implying the feature is proven.
