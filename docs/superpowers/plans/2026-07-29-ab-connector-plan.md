# Track ab-connector — SD-on-demand verify + ai_hd direct feed (connector repo)

Date: 2026-07-29. Spec: `docs/superpowers/specs/2026-07-29-ai-hd-direct-feed-design.md`.
Repo under change: `E:/Quadbridge/Veyviz/connector_sd_on_demand`, branch `sd_on_demand`
(HEAD `88b3d65 "sd on demand v1"`, working tree clean, `origin/sd_on_demand` already at
`88b3d65`). Source lives under `src/connector_enterprise/`; tests under `tests/` (stdlib
`unittest` — **pytest is not installed**, never plan a pytest invocation). This plan file
lives in the hub worktree and is NOT committed tonight.

## Goal

1. Record that the SD-on-demand work is already committed and its focused suites are green
   (Task A0 reduces to verification — the "sits uncommitted" claim in CURRENT_TASK.md is stale).
2. Implement the connector half of Track B: a second MediaMTX process bound only to the
   Tailscale CGNAT IP, serving `tenants/{t}/agents/{a}/{cam}/hd_ai` with `sourceOnDemand`
   and a per-path peer read allowlist, driven by additive policy fields
   `aiHdDelivery` / `aiHdAllowedPeers`, and gate the **cloud** hd_ai forwarder off when
   direct delivery is active. Entirely inert without policy (default `cloud`); the hub
   never sends `aiHdDelivery` yet, so every intermediate commit is production-safe.

## Constraints (binding)

- **No deploy, no cloud mutation, no image push.** Release verdict `NOT_READY`. Source +
  tests + commits in the connector repo only. No hub-monorepo source change tonight
  (registry `aiHdUrl`, vendor docs are the hub track, out of scope).
- Run suites as `python -m unittest tests.<module> ...` from the connector repo root.
- Commits: conventional `type(scope): lowercase subject`. Stage explicit file paths only —
  commit `88b3d65` accidentally included `__pycache__/*.pyc` and ~30 MB dist bundles; do
  not repeat that. Commit after each green step; if time runs out, commit what is green
  and report the remainder.
- **Guardrail citations** (docs/web-simplification/guardrails/, committed on
  `codex/web-simplification-v1`):
  - `workload-inventory.md` row 25 (mediamtx — cloud RTSP/WHEP broker): untouched as a
    workload. The cloud `hd_ai` publisher stops arriving per camera only when policy says
    `direct` — that is the intended cost effect; `hd_ai` is machine-only (browser WHEP
    rejects it, per spec), so no viewer path breaks.
  - `workload-inventory.md` row 28 (mqtt-bridge — consumes the connector state topic):
    every state/status payload change here is strictly additive keys.
  - `workload-inventory.md` row 30 (machine-ingress-tcp-gateway): untouched; camera ingest
    for sd/hd_source is unchanged.
  - `external-client-contract-map.md`: the mTLS alert-ingest contract
    (`POST /api/media/alerts`) is untouched — alert stills keep flowing regardless of
    delivery mode. `notification-delivery-matrix.md`: no notification surface touched.

## Design decisions (locked, from adversarial review; all line claims re-verified 2026-07-29)

- **The operative cloud-off gate lives in `_reconcile_hd_forwarders_for_sources`
  (app.py:1816-1846), not media_topology.py.** `state["topology_decision"]` (app.py:1753)
  is write-only dead state (single grep hit). The planner is still updated for
  consistency, but the transition logic is what runs.
- **Persistence is mandatory.** `_should_apply_policy_message` (app.py:1535-1538) discards
  the same-version retained policy after restart; if the new fields are not in
  `_camera_policy_snapshot` (app.py:1541) and `_restore_policy_state` (app.py:1378), a
  restart silently reverts delivery to cloud. Restart-shaped test required.
- **Second MediaMTX process, not a second bind.** Bundled MediaMTX is v1.18.2; one process
  has one `rtspAddress`. New duck-typed config class reused through the existing
  `LocalRelayProcess` (local_relay.py:102), own runtime dir/config/port.
- **Read allowlist = `authInternalUsers`** with `ips:` + per-path `read` permission —
  path-level `readIPs` does not exist in MediaMTX 1.x. Writing our own `authInternalUsers`
  replaces the permissive default any-user entry; the config test asserts the exact YAML.
- **Fail closed on invalid direct policy** (empty peers, non-CGNAT peer, or
  `CONNECTOR_MEDIA_ENGINE=direct` where no local MediaMTX exists): the cloud hd_ai sink
  KEEPS running and the error surfaces in `runtime_errors["hd_ai"]` →
  `streamRuntime.lastError`. Never silently dark, never silently direct.
- **No automatic fallback to cloud on direct listener failure** (spec): listener failure
  surfaces via the `directFeed` state block; an operator flips policy back.
- **Descoped tonight:** per-camera direct reader count and last-denied-peer (needs the
  MediaMTX API enabled + polled; stdout is DEVNULL at local_relay.py:125-131). Ship
  listener up/down only.
- **Camera-direct pull accepted:** the direct instance pulls the camera RTSP itself
  (`sourceOnDemand`), bypassing `SessionBudgetManager` (app.py:1697-1722). With viewer HD
  active the camera carries two HD sessions the budget cannot see. Documented ceiling;
  fold into the budget when hub integration lands.
- Naming: the delivery value `"direct"` is unrelated to `CONNECTOR_MEDIA_ENGINE=direct`
  (config.py:736 — camera→cloud with no local MediaMTX). Code/logs say
  `aiHdDelivery` / `direct_delivery_*` for the former, `media_engine` for the latter.

---

## Task 1 (A0) — verify SD-on-demand commit, record state

**Repo state first:** there is NO uncommitted SD-on-demand work. `git status` is clean;
commit `88b3d65 "sd on demand v1"` contains the SD-on-demand changes (app.py +81,
config.py, media_topology.py, tests) and `origin/sd_on_demand` points at it.

Steps:

1. `cd E:/Quadbridge/Veyviz/connector_sd_on_demand`
2. `git status --short` (expect empty), `git log --oneline -1` (expect `88b3d65`),
   `git log origin/sd_on_demand -1 --oneline` (expect `88b3d65`).
3. `python -m unittest tests.test_media_topology tests.test_app_policy tests.test_config`
   — expect **40 tests, OK** (verified 2026-07-29 during planning).
4. No commit. Report the verification result; note for later commits that `88b3d65`
   included `__pycache__` and dist bundles and that pattern must not repeat.

Rollback: nothing to roll back — read-only.

---

## Task 2 (B1) — tailnet direct-feed config class + helpers

**Files:** `src/connector_enterprise/local_relay.py`, `src/connector_enterprise/tailscale.py`,
`src/connector_enterprise/config.py`, `tests/test_local_relay.py`, `tests/test_tailscale.py`,
`tests/test_config.py`.

Edits to `local_relay.py`:

1. Add next to `is_loopback_host` (:14):

   ```python
   TAILNET_CGNAT = ipaddress.ip_network("100.64.0.0/10")

   def is_tailnet_cgnat_host(host: str) -> bool:
       try:
           ip = ipaddress.ip_address((host or "").strip())
       except ValueError:
           return False
       return ip.version == 4 and ip in TAILNET_CGNAT
   ```

   This automatically rejects `0.0.0.0`, loopback, LAN, and IPv6 (`fd7a:` tailnet v6).

2. Extract the body of `LocalRelayConfig.resolved_binary` (:57-64) into a module-level
   `_resolve_binary(raw: str) -> str`; both config classes call it.
3. Add the deliberate, separately-validated exception classes (frozen dataclasses):

   ```python
   @dataclass(frozen=True)
   class DirectFeedPath:
       path: str            # canonical tenants/{t}/agents/{a}/{cam}/hd_ai
       source_url: str      # camera HD RTSP URL (may contain credentials — same
                            # exposure class as the existing pull-mode relay config)
       read_peer_ips: tuple[str, ...]

   @dataclass(frozen=True)
   class DirectFeedRelayConfig:
       runtime_dir: Path
       bind_host: str                      # tailnet CGNAT IPv4, validated
       feeds: tuple[DirectFeedPath, ...]
       rtsp_port: int = 8555
       binary: str = "mediamtx"
       config_filename: str = "mediamtx-direct.yml"
   ```

   Duck-typed to `LocalRelayProcess` (it only uses `validate()`, `resolved_binary()`,
   `write()`, `config_path`, `bind_host`, `rtsp_port` — verified at local_relay.py:109-171).
   `validate()`: `is_tailnet_cgnat_host(bind_host)` else
   `ValueError("DIRECT_FEED bind host must be a tailnet CGNAT IPv4 (100.64.0.0/10)")`;
   port 1-65535; `feeds` non-empty; every feed has non-empty path/source and non-empty
   `read_peer_ips` with every peer passing `is_tailnet_cgnat_host` (fail closed — a
   policy typo cannot allowlist a LAN/public address).
   `write()` generates (do NOT copy the "Loopback relay only" header comment from :70):

   ```yaml
   # Generated by veyviz connector. Tailnet direct feed only.
   rtsp: yes
   rtspAddress: <bind_host>:<port>
   rtspTransports: [tcp] # avoids UDP 8000/8001 collision with the loopback instance
   rtmp: no
   hls: no
   webrtc: no
   srt: no
   api: no
   metrics: no
   pprof: no
   playback: no
   authInternalUsers:
     - user: any
       ips: ['<peer1>', ...] # one user entry PER feed, that feed's peers
       permissions:
         - action: read
           path: '<feed path>'
   paths:
     '<feed path>':
       source: '<source_url>' # _yaml_quote
       sourceOnDemand: yes
   ```

   Providing `authInternalUsers` replaces MediaMTX's permissive default any-user entry;
   no `publish` permission appears anywhere in the file (sources are server-pulled), and
   the explicit protocol/api off-list prevents the tailnet instance exposing HLS/RTMP/API
   defaults or colliding with the loopback instance's default ports.

4. Add module-level `direct_delivery_state(desired: dict, *, media_engine: str = "fanout") -> str`
   returning `"off" | "active" | "invalid_peers" | "unsupported_engine"`:
   delivery != "direct" → off; media_engine == "direct" → unsupported_engine (no local
   MediaMTX exists in that engine, config.py:736); peers empty or any peer not CGNAT →
   invalid_peers; else active. Lives here (not app.py) so mqtt_runtime can import it
   without a cycle.

Edit to `tailscale.py`: add `tailscale_ipv4() -> str` mirroring `_tailscale_joined`
(:81-95): run `[tailscale_bin, "status", "--json"]`, return the first entry of
`payload["Self"]["TailscaleIPs"]` that passes `is_tailnet_cgnat_host` (the list contains
both the CGNAT IPv4 and an `fd7a:` IPv6 — select the IPv4), else `""`. Import the helper
from `.local_relay`.

Edit to `config.py`: add field `direct_feed_rtsp_port: int = 8555` next to
`local_relay_rtsp_port` (:266) and parse `get_env_int("DIRECT_FEED_RTSP_PORT", 8555)`
next to :737. The direct instance reuses `local_relay_bin`.

Tests (mirror existing `unittest` style in `tests/test_local_relay.py`):

- `is_tailnet_cgnat_host`: true for `100.64.0.1`/`100.101.102.103`; false for
  `127.0.0.1`, `0.0.0.0`, `192.168.1.20`, `100.63.255.255`, `fd7a::1`, `""`.
- Config-generation test asserting the exact YAML: `rtspAddress`, `rtspTransports: [tcp]`,
  every protocol/api line off, the `authInternalUsers` entry with `ips:` + per-path read
  permission, `sourceOnDemand: yes`, and **no** permissive entry (assert `"- action: publish"`
  absent and `"ips: []"` absent).
- validate() rejections: loopback bind, `0.0.0.0`, empty feeds, empty peers, LAN peer.
- `direct_delivery_state` matrix incl. `unsupported_engine` for `media_engine="direct"`.
- `tailscale_ipv4` with `subprocess.run` patched (SimpleNamespace style of
  `tests/test_tailscale.py`): picks the CGNAT IPv4 out of a mixed v4/v6 list; `""` on
  rc!=0 / bad JSON / no CGNAT v4.
- `test_config.py`: `DIRECT_FEED_RTSP_PORT` env round-trip.

Verify: `python -m unittest tests.test_local_relay tests.test_tailscale tests.test_config`

Commit: `feat(direct-feed): add tailnet-bound mediamtx config with peer read allowlist`
(stage only the six named files). Rollback: revert this one commit; nothing references
the new classes yet.

---

## Task 3 (B2) — additive policy parse + persistence/restore

**Files:** `src/connector_enterprise/app.py`, `tests/test_app_policy.py`.

All defaults mean "cloud" — absent fields reproduce today's behavior exactly.

1. `_handle_policy_message` (parse site app.py:744-763): after the existing
   `ai_hd_enabled` / `sd_enabled` parse add:
   ```python
   raw_delivery = str(payload.get("aiHdDelivery", "") or "").strip().lower()
   ai_hd_delivery = raw_delivery if raw_delivery in {"cloud", "direct"} else "cloud"
   raw_peers = payload.get("aiHdAllowedPeers")
   ai_hd_peers = (
       [str(p).strip() for p in raw_peers if str(p).strip()]
       if isinstance(raw_peers, list) else []
   )
   ```
   Log `policy_ai_hd_delivery_invalid` (WARNING) when `raw_delivery` is non-empty and
   unknown. Write `policy_state["aiHdDelivery"] = ai_hd_delivery` and
   `policy_state["aiHdAllowedPeers"] = ai_hd_peers` alongside the existing writes at
   :760-764. When delivery is direct and `direct_delivery_state` (import from
   `.local_relay`) says `invalid_peers`, log `ai_hd_direct_policy_invalid` (WARNING) —
   the transition gate in Task 4 keeps cloud running for this case.
2. `_sync_desired_from_policy_state` (app.py:1409-1423): add
   `desired["aiHdDelivery"] = str(policy_state.get("aiHdDelivery", "cloud") or "cloud")` and
   `desired["aiHdAllowedPeers"] = list(policy_state.get("aiHdAllowedPeers", []) or [])`.
   (`desired` is published wholesale on the state topic at mqtt_runtime.py:377 and in the
   status file at app.py:886 — additive keys; tailnet IPs are product-owned config, not
   secrets.)
3. `_camera_policy_snapshot` (app.py:1541-1567): add both keys top-level, mirroring
   `sdEnabled` at :1550, sourced from `desired`.
4. `_restore_policy_state` (app.py:1378-1406): add
   `"aiHdDelivery": str(raw.get("aiHdDelivery", desired.get("aiHdDelivery", "cloud")) or "cloud")`
   and the peers list (default `[]`, drop blank entries).
5. Camera-state init (app.py:509-540): `desired` gains
   `"aiHdDelivery": restored_policy.get("aiHdDelivery", "cloud")` and
   `"aiHdAllowedPeers": restored_policy.get("aiHdAllowedPeers", [])`; `policy_state`
   gains the same two from `restored_policy`.

Tests in `tests/test_app_policy.py` (mirror
`test_restore_policy_state_round_trips_sd_enabled` at :519):

- Restore round-trips delivery + peers; absent fields restore to `("cloud", [])`.
- **Restart-shaped test** (the reason persistence exists): build a policy_state with
  `lastAppliedVersion: 13, aiHdDelivery: "direct", aiHdAllowedPeers: ["100.90.80.70"]`,
  round-trip through restore, then assert
  `_should_apply_policy_message(policy_state, 13)` is **False** while the restored state
  still says direct — i.e. the retained same-version policy is discarded after restart
  and only persistence prevents a silent revert to cloud delivery.
- `_sync_desired_from_policy_state` copies both fields into `desired`.

Verify: `python -m unittest tests.test_app_policy tests.test_config`

Commit: `feat(policy): parse and persist aiHdDelivery and aiHdAllowedPeers additively`.
Rollback: revert commit; fields are parsed but consumed by nothing yet, so behavior is
identical either way.

---

## Task 4 (B3) — gate the cloud hd_ai sink on direct delivery

**Files:** `src/connector_enterprise/app.py`, `src/connector_enterprise/media_topology.py`,
`tests/test_app_policy.py`, `tests/test_media_topology.py`.

The operative change (blocker fix — NOT media_topology.py alone):

1. In `_reconcile_hd_forwarders_for_sources`, inside the per-camera loop, compute once
   **before** the planner call at app.py:1753:
   ```python
   direct_state = direct_delivery_state(
       desired,
       media_engine=str(getattr(settings, "media_engine", "fanout") or "fanout"),
   )
   ```
   (with `settings=None`, as in every existing test, `getattr` yields "fanout" — engine-capable.)
2. hd_ai transition block (app.py:1816-1846):
   ```python
   ai_requested = bool(desired.get("aiHdEnabled", False))
   if direct_state == "active":
       ai_requested = False   # direct instance carries the feed; this is where the money is
   ```
   then, after the existing admission/budget checks, surface fail-closed errors without
   stopping the cloud sink:
   ```python
   if ai_should_run and direct_state == "invalid_peers":
       ai_error = "direct_policy_invalid"
   if ai_should_run and direct_state == "unsupported_engine":
       ai_error = "direct_unsupported_media_engine"
   ```
   `_apply_hd_forwarder_state` (app.py:1949-1980) records a non-empty error into
   `runtime_errors["hd_ai"]` and warn-logs `hd_ai_forwarder_failed` while still enabling
   the forwarder — so cloud keeps flowing and the error reaches
   `streamRuntime.lastError` via `_camera_variant_error` (app.py:1324-1337) with zero new
   plumbing. Add a comment noting the accepted budget blindness: the direct instance's
   camera pull bypasses `SessionBudgetManager` (app.py:1697-1722).
3. Same one-line gate in `_reconcile_hd_ai_forwarder_state` (app.py:1615):
   `desired = bool(...aiHdEnabled...) and direct_delivery_state(state.get("desired", {}), media_engine=...) != "active"`.
   (This function is currently called only by the unused closure `_reconcile_hd_ai`
   at app.py:615 and by tests — gate it anyway so no future caller reintroduces the leak.)
4. Planner consistency (media_topology.py — dead-written state, kept in sync for the
   spec's paper trail): add `ai_hd_delivery: str = "cloud"` to `StreamIntent` (additive
   default, no existing test changes); in `decide()`,
   `ai_cloud_enabled = ai_enabled and intent.ai_hd_delivery != "direct"` replaces
   `ai_enabled` in `hd_needed` (:79), the hd-source priority pick (:98), and the hd_ai
   sink `enabled` (:116) with reason `"direct_delivery_active"` when gated. At the call
   site (app.py:1753-1769) pass the **resolved** value:
   `ai_hd_delivery="direct" if direct_state == "active" else "cloud"` — the planner never
   sees an unvalidated policy.

Tests — transitions in `tests/test_app_policy.py` using the existing `_FakeForwarder` +
`settings=None` pattern (:403-455):

- direct active (`aiHdDelivery: "direct"`, peers `["100.90.80.70"]`): hd_ai forwarder
  disabled, `runtime_errors["hd_ai"] == ""`; sd and viewer unaffected.
- direct with empty peers: hd_ai forwarder **stays enabled**,
  `runtime_errors["hd_ai"] == "direct_policy_invalid"`.
- direct with LAN peer `192.168.1.50`: same fail-closed outcome.
- `_reconcile_hd_ai_forwarder_state` with direct-active desired → returns False, forwarder off.
- unsupported_engine is covered at the helper level in `tests/test_local_relay.py`
  (Task 2) — do not construct a fake `settings` here; a non-None settings would drag in
  `AdmissionController`.

Tests — planner in `tests/test_media_topology.py` (mirror the `_decide` helper):

- `ai_hd_enabled=True, ai_hd_delivery="direct"`: no `hd_ai` sink enabled, no hd source
  enabled (viewer off), hd_ai sink reason `"direct_delivery_active"`.
- direct + viewer on: hd source stays for the viewer, `hd_source` sink only.

Verify: `python -m unittest tests.test_app_policy tests.test_media_topology tests.test_local_relay`

Commit: `feat(direct-feed): gate cloud hd_ai sink off when direct delivery is active`.
Safe pre-Task-5 because no production policy carries `aiHdDelivery: "direct"` (hub work
is a later track). Rollback: revert commit → cloud sink follows `aiHdEnabled` exactly as
today.

---

## Task 5 (B4) — run the direct listener and report up/down

**Files:** `src/connector_enterprise/app.py`, `src/connector_enterprise/mqtt_runtime.py`,
`tests/test_app_policy.py`, `tests/test_mqtt_runtime.py`.

1. Module-level pure function in app.py (testable, mirrors `_relay_sources_for_cameras`
   at :1187):
   ```python
   def _desired_direct_feeds(cameras_state, *, tenant_id, media_engine):
       feeds, camera_ids = [], []
       for camera_id, state in cameras_state.items():
           desired = state.get("desired", {})
           if not desired.get("aiHdEnabled"):
               continue
           if direct_delivery_state(desired, media_engine=media_engine) != "active":
               continue
           camera = state.get("camera_config")
           hd_source = str(getattr(camera, "hd_source", "") or "").strip()
           if not hd_source:
               continue
           feeds.append(DirectFeedPath(
               path=f"tenants/{tenant_id}/agents/{state.get('agent_id', '')}/{camera_id}/hd_ai",
               source_url=hd_source,
               read_peer_ips=tuple(
                   str(p).strip() for p in desired.get("aiHdAllowedPeers", []) if str(p).strip()
               ),
           ))
           camera_ids.append(camera_id)
       return tuple(feeds), camera_ids
   ```
2. In `run()`, near the local-relay setup (app.py:211-239): create the shared dict
   `direct_feed_state = {"running": False, "bindHost": "", "rtspPort": 0, "lastError": "",
"lastErrorDetail": "", "activeCameraIds": []}`, a holder
   `direct_feed_runtime = {"process": None, "config": None}`, and a `threading.Lock`.
   Reference the shared dict from every camera state at init (:515-547):
   `state["direct_feed"] = direct_feed_state`.
3. Closure `_reconcile_direct_feed(*, reason)` (lock-guarded, idempotent):
   - `feeds, camera_ids = _desired_direct_feeds(cameras_state, tenant_id=tenant_id, media_engine=media_engine)`
   - empty → stop process if running, reset `direct_feed_state` (clear `activeCameraIds`), return.
   - `ip = tailscale_ipv4()`; empty → `lastError="direct_tailnet_ip_unavailable"`,
     warn-log once per change (mirror the dedup in `_local_relay_watchdog` :786-808), return.
     A stale/re-enrolled tailnet IP lands here or as `relay_start_failed`
     (EADDRNOTAVAIL) via the existing `LocalRelayProcess` error pattern.
   - Build `DirectFeedRelayConfig(runtime_dir=settings.paths.state_root / "direct-feed",
bind_host=ip, rtsp_port=settings.direct_feed_rtsp_port, binary=settings.local_relay_bin,
feeds=feeds)`. Frozen dataclasses compare by value: if config changed, stop the old
     process; if no live process, `LocalRelayProcess(config).start()` and copy its
     `snapshot()` fields + `activeCameraIds` into `direct_feed_state`. Never touch the
     loopback relay process. **No cloud fallback on failure** — the Task 4 gate is
     policy-derived; a dead listener is an operator-visible outage by design (spec: no
     silent $191/mo re-add).
   - Camera RTSP credentials get written into `mediamtx-direct.yml` — same exposure class
     as the existing pull-mode relay config; no new handling tonight.
4. Call `_reconcile_direct_feed(reason=reason)` first inside the `_reconcile_hd_forwarders`
   closure (app.py:626-634) so connect/disconnect/policy/control all reconcile it, and add
   a `_direct_feed_watchdog` daemon thread mirroring `_local_relay_watchdog`
   (app.py:786-811) that calls `_reconcile_direct_feed(reason="direct_feed_watchdog")`
   every 2 s (restarts a dead process, retries a stale IP).
5. Reporting (up/down only — reader counts/denied peers deferred to hub integration):
   - `_write_status_file` per-camera payload (app.py:882-916): add
     `"directFeed": {"active": camera_id in direct_feed_state["activeCameraIds"],
"running": ..., "bindHost": ..., "rtspPort": ..., "lastError": ..., "lastErrorDetail": ...}`.
   - `build_camera_state_payload` (mqtt_runtime.py:342-439): same additive block from
     `state_objs.get("direct_feed") or {}`. Strictly additive keys — hub mqtt-bridge
     (workload-inventory row 28) ignores unknown fields.

Tests:

- `tests/test_app_policy.py`: `_desired_direct_feeds` — direct-active camera yields the
  canonical path + peers; cloud/invalid/aiHdEnabled-false/missing-hd cameras yield nothing.
- `tests/test_mqtt_runtime.py`: extend the payload test around :178 — `directFeed` block
  present with `active` membership honored, and safe defaults when `direct_feed` is absent.

Verify: `python -m unittest tests.test_app_policy tests.test_mqtt_runtime tests.test_state_publish tests.test_local_relay`

Commit: `feat(direct-feed): run tailnet direct listener and report its state`.
Rollback: revert commits in order Task 5 → 4 → 3 → 2; each is a self-contained unit, and
the whole feature is inert unless a policy says `aiHdDelivery: "direct"`, which nothing
in production sends yet.

## Out of scope tonight (report as remainder if reached)

Hub registry `aiHdUrl` + inventory surfacing + vendor-doc addendum (spec "Hub read path"),
reader-count/denied-peer observability (needs the MediaMTX API), the pilot proof
(`check-service-client-hd-ai-stream.mjs` direct variant), and any deployment.
