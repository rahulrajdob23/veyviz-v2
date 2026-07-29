# Track ab-connector — SD-on-demand verification + ai_hd direct feed over tailnet

Date: 2026-07-29. Spec: `docs/superpowers/specs/2026-07-29-ai-hd-direct-feed-design.md`
(hub worktree). Implementation repo for ALL tasks:
`E:/Quadbridge/Veyviz/connector_sd_on_demand`, branch `sd_on_demand` (remote
`accumenbridge/connector_linux_bundle`). Tree is CLEAN; HEAD is `88b3d65` "sd on demand
v1". Source lives under `src/connector_enterprise/`; tests under `tests/` (stdlib
`unittest`, **pytest is not installed** — never plan a `pytest` invocation).

## Goal

1. Verify the already-committed SD-on-demand work (`88b3d65`) — the working tree is
   clean; there is nothing to commit.
2. Implement the connector half of the direct feed: a second, tailnet-bound MediaMTX
   process serving `tenants/{t}/agents/{a}/{cam}/hd_ai` with `sourceOnDemand`, read
   access restricted to `aiHdAllowedPeers`, driven by two new additive policy fields
   (`aiHdDelivery`, `aiHdAllowedPeers`), and — the money change — **stop the cloud
   `hd_ai` publisher when `aiHdDelivery == "direct"`** (the ≈$191/mo item). Default
   entirely off without policy (absent field == cloud == today's behavior).

## Load-bearing corrections to the spec (all verified in source 2026-07-29)

- **The cloud sink is NOT stopped by `media_topology.py`.** `state["topology_decision"]`
  is assigned at `app.py:1753` and read nowhere (single repo-wide reference). The cloud
  `hd_ai` forwarder is driven by `desired["aiHdEnabled"]` → `ai_should_run` in
  `_reconcile_hd_forwarders_for_sources` (`app.py:1816-1846`). The gate goes there.
  The planner change is a mirror for test symmetry only.
- **"Second listener" = second MediaMTX process.** One MediaMTX v1.18.2 process has one
  `rtspAddress`. Reuse `LocalRelayConfig` (pull mode already emits `sourceOnDemand: yes`,
  `local_relay.py:85`) via a frozen-dataclass subclass with its own `runtime_dir`,
  `config_filename`, port, and its own watchdog. `validate()`/`write()` hard-fail
  non-loopback (`local_relay.py:47-49`; `write()` calls `validate()` at `:67`), so the
  subclass overrides both.
- **Per-path `readIPs` no longer exists in MediaMTX v1.18.2.** The only mechanism is
  top-level `authInternalUsers` (user `any`, `ips: [...]`, `permissions: [{action:
read, path: ...}]`). Omitting it = allow-all — on the shared product tailnet where
  every tenant's connector and the hub LB live (workload-inventory.md rows 30-31), that
  is a cross-tenant camera exposure. **Always emit `authInternalUsers`; fail closed
  (config invalid, listener not started) when any path has empty/absent peers.** Peers
  are validated inside CGNAT `100.64.0.0/10` exactly like the bind address.
- **Loopback is enforced in TWO places.** Besides `local_relay.py:47-49`,
  `production_validate.py:81-87` errors unless `LOCAL_RELAY_BIND_HOST` is loopback for
  relay/fanout engines (`:91-97` pins fanout to pull mode). The direct-feed bind is a
  **separate knob** (`DIRECT_FEED_BIND_HOST`, never `LOCAL_RELAY_BIND_HOST`), and
  `production_validate.py` gains the matching CGNAT validation.
- **Policy fields flow through FIVE sites**, not one: `_handle_policy_message`
  (`app.py:707-766`), per-camera init from restored policy (`app.py:509-548`),
  `_camera_policy_snapshot` (`app.py:1541-1567`), `_restore_policy_state`
  (`app.py:1378-1406`), `_sync_desired_from_policy_state` (`app.py:1409-1423`).
  Missing the snapshot/restore pair silently flips direct back to cloud on connector
  restart until the retained policy re-arrives — the exact silent cost re-add the spec
  forbids, made intermittent by MQTT retention.
- **Scope to `CONNECTOR_MEDIA_ENGINE=fanout`** (the default, `config.py:265,736`; engine
  branches at `app.py:208-257,549-601`). Only fanout has a pull-mode loopback relay the
  tailnet process can source from (`rtsp://127.0.0.1:8554/relay/<cam>/hd`), avoiding an
  extra camera RTSP session. On `relay`/`direct` engines a direct-delivery request fails
  closed with a state-topic error.
- **State topic ships listener up/down only.** Per-camera reader count and last-denied
  peer need the MediaMTX API (`api: yes` + polling `/v3/paths`) or log parsing (stdout
  is piped to DEVNULL, `local_relay.py:127`) — deferred to the pilot step.
  `streamRuntime.lastError` already surfaces `runtime_errors["hd_ai"]` via
  `_camera_last_error` (`mqtt_runtime.py:361,432`), so error strings written there
  reach the hub for free.
- **Admission/thermal ceiling acknowledged, not solved tonight:** `sourceOnDemand`
  pulls triggered by the AI peer bypass `AdmissionController.can_start_ai_hd`
  (`app.py:1825-1831`) and `SessionBudgetManager` (`app.py:1697-1722`). Sourcing from
  the loopback relay removes the extra camera session; the accounting gap gets a
  `ponytail:` comment naming the ceiling and the upgrade path (MediaMTX API reader
  counts).

## Constraints (binding)

- **No deploy, no cloud mutation, no image push, no terraform apply, no kubectl.**
  Release verdict is `NOT_READY`. Source + tests + docs only, sequential in one agent.
- Policy contract is strictly additive: absent `aiHdDelivery` == `"cloud"`; no behavior
  change for any existing tenant. **No automatic fallback to cloud on direct failure**
  (spec: silent fallback silently re-adds $191/mo) — failures surface as
  `runtime_errors["hd_ai"]` → `streamRuntime.lastError`.
- The connector repo **tracks `__pycache__/*.pyc` and `dist/*.tar.gz` (~30 MB each)**;
  `88b3d65` already churned them. Tonight's commits stage `src/connector_enterprise/`,
  `tests/`, and `config/server.env.example` **by explicit path only** — never
  `git add -A`. Do not run `build.py`. The final commit message notes the dist bundles
  are stale until `build.py` reruns (the spec's "ships in the same connector release as
  A0" claim holds only after a rebuild).
- Tests: `python -m unittest tests.<module> ...` from the connector repo root.
  Baseline verified 2026-07-29: the three focused suites → `Ran 40 tests ... OK`.
- Guardrails cited (hub worktree, `docs/web-simplification/guardrails/`): this track
  changes **zero production workloads**. `workload-inventory.md` row 25 (mediamtx,
  "every RTSP publish and WHEP session") is untouched — cloud MediaMTX keeps serving
  cloud-mode tenants; direct mode only removes the `hd_ai` publish for direct cameras,
  which no browser consumes (spec: WHEP rejects `hd_ai`, machine-only). Rows 30-31
  (machine-ingress + redis-publisher-gateway, today's only tailnet surfaces) are
  untouched; SD/alert/heartbeat ingest continues through row 30 unchanged.
  `notification-delivery-matrix.md`: no notification path touched.
  `external-client-contract-map.md`: the AI runtime's registration/mTLS identity is
  unchanged; only where it reads `hd_ai` from moves; alert evidence stills continue
  via the ingest API. Known guardrail gap (hub-track doc addendum, NOT this track):
  the inventory calls the tailscale LB "the only ingress for edge cameras" — the
  direct feed adds a connector-as-server tailnet surface.
- Commits: conventional `type(scope): subject`, lowercase first word after the colon.
  Each commit independently green; if time runs out, commit what is green and report
  the remainder.

---

## Task 1 (A0) — verification only: SD-on-demand is already committed

The track brief said "commit the existing uncommitted SD-on-demand work". That premise
is false: `git status --porcelain` in `E:/Quadbridge/Veyviz/connector_sd_on_demand`
returns nothing. The work is commit `88b3d65` "sd on demand v1" (2026-07-28 21:01 IST),
touching `src/connector_enterprise/{app,config,media_topology}.py`,
`config/server.env.example` (`SD_ON_DEMAND=true`), and tests (plus tracked
`.pyc`/`dist` churn). **Commit nothing.**

Steps:

1. `cd E:/Quadbridge/Veyviz/connector_sd_on_demand`
2. `git status --porcelain` → must be empty; `git log --oneline -1` → `88b3d65`.
3. Confirm the commit is the SD-on-demand work:
   `git show --stat 88b3d65 | head -40` — expect the `sd_enabled` gate in
   `media_topology.py`, `SD_ON_DEMAND` in `config.py`/`server.env.example`,
   `sdEnabled` policy handling in `app.py`.
4. Run the focused tests:
   `python -m unittest tests.test_media_topology tests.test_app_policy tests.test_config`
   Expected: `Ran 40 tests ... OK` (verified passing 2026-07-29).

Rollback: nothing to roll back — read-only. If tests failed, stop and report; do not
"fix forward" A0 inside Track B commits.

---

## Task 2 (B, commit 1) — policy fields end to end: parse, persist, restore

Files: `src/connector_enterprise/app.py`, `src/connector_enterprise/local_relay.py`,
`tests/test_app_policy.py`, `tests/test_local_relay.py`.

Steps:

1. `local_relay.py`: beside `is_loopback_host` (line 14), add

   ```python
   _TAILNET_CGNAT = ipaddress.ip_network("100.64.0.0/10")

   def is_tailnet_host(host: str) -> bool:
       try:
           return ipaddress.ip_address((host or "").strip()) in _TAILNET_CGNAT
       except ValueError:
           return False
   ```

2. `app.py`: two module-level parse helpers (module-level so tests can import them the
   way `test_app_policy.py:12-25` imports `_restore_policy_state`):
   - `_parse_ai_hd_delivery(value) -> str`: `"direct"` iff
     `str(value or "").strip().lower() == "direct"`, else `"cloud"` (absent == cloud,
     unknown value == cloud — strictly additive).
   - `_parse_ai_hd_allowed_peers(value) -> list[str]`: accept a list; keep entries
     passing `is_tailnet_host`; return sorted de-duplicated strings. Anything else
     (non-list, LAN IPs, hostnames, garbage) is dropped — a bad peer never widens
     access, it narrows it (fail closed).
3. Thread both fields through all five policy sites:
   - `_handle_policy_message` (~`app.py:744-764`): after the `ai_hd_enabled` /
     `sd_enabled` parse, set `desired_state["aiHdDelivery"]`,
     `desired_state["aiHdAllowedPeers"]` and the same two keys on `policy_state`,
     using the helpers on `payload.get("aiHdDelivery")` /
     `payload.get("aiHdAllowedPeers")`.
   - Per-camera init (~`app.py:520-540`): in the `"desired"` dict add
     `"aiHdDelivery": _parse_ai_hd_delivery(restored_policy.get("aiHdDelivery"))` and
     `"aiHdAllowedPeers": _parse_ai_hd_allowed_peers(restored_policy.get("aiHdAllowedPeers"))`;
     mirror both into the `"policy_state"` dict.
   - `_camera_policy_snapshot` (~`app.py:1546-1555`): persist `"aiHdDelivery"` and
     `"aiHdAllowedPeers"` from `policy_state`.
   - `_restore_policy_state` (~`app.py:1388-1406`): restore both with defaults
     (`"cloud"`, `[]`), running them through the parse helpers.
   - `_sync_desired_from_policy_state` (~`app.py:1415-1423`): copy both from
     `policy_state` into `desired`.
4. Tests, mirroring `test_restore_policy_state_round_trips_sd_enabled` (added by
   88b3d65 in `tests/test_app_policy.py`):
   - restore round-trips `aiHdDelivery`/`aiHdAllowedPeers`; absent → `"cloud"` / `[]`.
   - `_parse_ai_hd_delivery`: `"direct"`, `" DIRECT "`, `"cloud"`, `None`, `"weird"`.
   - `_parse_ai_hd_allowed_peers`: keeps `100.64.0.9`, drops `192.168.1.5`,
     `"evil-host"`, non-list input.
   - `_sync_desired_from_policy_state` copies both fields.
   - `tests/test_local_relay.py`: `is_tailnet_host` truth table (`100.64.0.1` true,
     `100.127.255.255` true, `100.128.0.0` false, `127.0.0.1` false, `0.0.0.0` false,
     `"localhost"` false).

Verify:
`python -m unittest tests.test_app_policy tests.test_local_relay tests.test_media_topology tests.test_config`

Commit (explicit paths only):
`git add src/connector_enterprise/app.py src/connector_enterprise/local_relay.py tests/test_app_policy.py tests/test_local_relay.py`
`git commit -m "feat(policy): parse and persist aiHdDelivery and aiHdAllowedPeers additively"`

Rollback: `git revert <commit>` — pure additive state plumbing, nothing reads the new
fields yet, so reverting restores today's behavior exactly.

---

## Task 3 (B, commit 2) — tailnet direct-feed config class, tailscale IP helper, preflight

Files: `src/connector_enterprise/local_relay.py`,
`src/connector_enterprise/tailscale.py`, `src/connector_enterprise/config.py`,
`src/connector_enterprise/production_validate.py`, `config/server.env.example`,
`tests/test_local_relay.py`, `tests/test_tailscale.py`, `tests/test_config.py`,
`tests/test_production_validate.py`.

Steps:

1. `local_relay.py`: frozen dataclass subclass:
   ```python
   @dataclass(frozen=True)
   class TailnetDirectFeedConfig(LocalRelayConfig):
       rtsp_port: int = 8555
       source_mode: str = "pull"
       config_filename: str = "mediamtx-direct.yml"
       path_readers: dict[str, tuple[str, ...]] | None = None
   ```

   - `validate()` (full override; do NOT call `super().validate()` — the parent
     enforces loopback): bind_host must pass `is_tailnet_host` (rejects loopback,
     `0.0.0.0`, LAN); port 1-65535; `relay_sources` non-empty; **every** path in
     `relay_sources` must have a non-empty tuple in `path_readers` and every reader
     must pass `is_tailnet_host` — otherwise `ValueError` (fail closed; an omitted
     `authInternalUsers` in MediaMTX v1.18.2 means allow-all on the shared tailnet).
   - `write()` (full override; the parent's `write()` calls the loopback `validate()`
     at `local_relay.py:67`, so it cannot be reused): calls `self.validate()`, then
     emits
     ```yaml
     # Generated by veyviz connector. Tailnet direct AI feed.
     rtsp: yes
     rtspAddress: <bind>:<port>
     authInternalUsers:
       - user: any
         ips: ['100.x.y.z']
         permissions:
           - action: read
             path: tenants/{t}/agents/{a}/{cam}/hd_ai
     paths:
       tenants/{t}/agents/{a}/{cam}/hd_ai:
         source: 'rtsp://127.0.0.1:8554/relay/<cam>/hd'
         sourceOnDemand: yes
     ```
     One `authInternalUsers` entry per unique reader IP, permissions listing exactly
     the paths that allow that IP (`_yaml_quote` for sources and IPs; path keys
     unquoted like the parent at `:78-87`). Never a `paths: all:` wildcard, never an
     entry without `ips`.
2. `tailscale.py`: add module-level
   `def tailscale_self_ipv4() -> str:` — `_find_tailscale_binary()`; run
   `[bin, "ip", "-4"]` via `subprocess.run(capture_output=True, text=True,
check=False)`; return the first non-empty stdout line stripped; `""` on any
   failure. Do not hand-configure the bind IP anywhere.
3. `config.py`: `Settings` fields (after `sd_on_demand`, line ~276)
   `direct_feed_bind_host: str = ""` (empty = auto-detect at runtime) and
   `direct_feed_rtsp_port: int = 8555`; env loads (near line ~751)
   `DIRECT_FEED_BIND_HOST` (plain `os.getenv(...).strip()`) and
   `DIRECT_FEED_RTSP_PORT` (`get_env_int`). Two commented example lines in
   `config/server.env.example` next to the `SD_ON_DEMAND` block.
4. `production_validate.py`: inside the existing `media_engine in {"relay","fanout"}`
   block (after line 90): read `direct_feed_bind_host` via `getattr`; if set and not
   `is_tailnet_host(...)` → error
   `"DIRECT_FEED_BIND_HOST must be a tailscale CGNAT (100.64.0.0/10) address"`;
   range-check `direct_feed_rtsp_port`; add both to `summary`. Never touch the
   `LOCAL_RELAY_BIND_HOST` loopback checks at lines 81-87.
5. Tests mirroring `tests/test_local_relay.py` style:
   - config writes `rtspAddress: 100.64.0.5:8555`, `authInternalUsers`, per-IP `ips:`,
     `action: read` per path, `sourceOnDemand: yes`, no `source: publisher`, no `all:`.
   - `validate()` rejects: loopback bind, `0.0.0.0`, LAN bind, missing `path_readers`,
     a path with an empty readers tuple, a non-CGNAT reader.
   - `tests/test_tailscale.py`: `tailscale_self_ipv4` returns first line / `""` on
     failure (monkeypatch module internals like the existing test does).
   - `tests/test_production_validate.py`: LAN `direct_feed_bind_host` errors; CGNAT
     passes; unset skips.
   - `tests/test_config.py`: env defaults round-trip.

Verify:
`python -m unittest tests.test_local_relay tests.test_tailscale tests.test_config tests.test_production_validate`

Commit:
`git add src/connector_enterprise/local_relay.py src/connector_enterprise/tailscale.py src/connector_enterprise/config.py src/connector_enterprise/production_validate.py config/server.env.example tests/test_local_relay.py tests/test_tailscale.py tests/test_config.py tests/test_production_validate.py`
`git commit -m "feat(relay): tailnet direct-feed mediamtx config with cgnat bind and per-path reader auth"`

Rollback: `git revert <commit>` — the class is unreferenced by runtime code until
commit 3, so reverting is inert.

---

## Task 4 (B, commit 3) — app wiring: stop the cloud sink, run the tailnet process, report state

Files: `src/connector_enterprise/app.py`, `src/connector_enterprise/media_topology.py`,
`src/connector_enterprise/mqtt_runtime.py`, `tests/test_app_policy.py`,
`tests/test_media_topology.py`, `tests/test_mqtt_runtime.py`.

Steps:

1. **Cloud sink gate — the money change.** In `_reconcile_hd_forwarders_for_sources`
   (`app.py:1816-1822`):
   ```python
   ai_requested = bool(desired.get("aiHdEnabled", False))
   ai_direct = ai_requested and str(desired.get("aiHdDelivery", "cloud")) == "direct"
   ai_should_run, ai_error = _hd_variant_outcome(
       source=hd_source,
       desired=ai_requested and not ai_direct,
       ...
   )
   ```
   Direct mode therefore stops (and keeps stopped) the cloud `hd_ai` publisher —
   **never** fall back to cloud on direct failure. Admission/budget checks below only
   fire when `ai_should_run` is true, so direct cameras stop consuming
   `max_active_ai_hd` slots for the cloud leg.
2. **Planner mirror (tests only — `topology_decision` is write-only).**
   `media_topology.py`: `StreamIntent` gains `ai_hd_delivery: str = "cloud"`; in
   `decide()` the `hd_ai` `SinkPlan` becomes
   `enabled=bool(hd_source) and ai_enabled and intent.ai_hd_delivery != "direct"`,
   reason `"direct_delivery"` when gated by delivery. Pass
   `ai_hd_delivery=str(desired.get("aiHdDelivery", "cloud"))` into the `StreamIntent`
   at `app.py:1753`. Sources unchanged.
3. **Direct feed runtime.** In `run()` (`app.py`), after `_persist_policy_snapshot`
   (~line 608), a closure plus holder `direct_feed = {"process": None, "config": None}`:
   - `_reconcile_direct_feed()`: walk `cameras_state`; a camera wants direct iff
     `desired["aiHdEnabled"]` and `desired["aiHdDelivery"] == "direct"`. For each:
     - peers empty → `state["runtime_errors"]["hd_ai"] = "direct_peers_missing"`, skip
       (fail closed).
     - not (`fanout_engine_enabled` and `local_relay_config is not None`) →
       `"direct_requires_fanout_engine"`, skip (fail closed on relay/direct engines).
     - else path `f"tenants/{tenant_id}/agents/{state['agent_id']}/{camera_id}/hd_ai"`
       → source `local_relay_config.relay_url(camera_id, "hd")` (the loopback relay's
       existing fanout output — no extra camera RTSP session), readers = peers.
   - No wanted paths → stop and clear any running process, pop
     `state["direct_feed_process"]` everywhere.
   - Wanted: bind = `settings.direct_feed_bind_host or tailscale_self_ipv4()`; empty →
     `"direct_bind_unavailable"` on each direct camera, stop. Build
     `TailnetDirectFeedConfig(runtime_dir=settings.paths.state_root / "direct-feed",
bind_host=bind, rtsp_port=settings.direct_feed_rtsp_port,
binary=settings.local_relay_bin, relay_sources=..., path_readers=...)`. If it
     differs from `direct_feed["config"]` → stop old process, start
     `LocalRelayProcess(config)`; on start failure write `"direct_listener_failed"`
     into each direct camera's `runtime_errors["hd_ai"]`. Store the process on each
     direct camera as `state["direct_feed_process"]`.
   - `# ponytail:` comment on the closure: sourceOnDemand pulls triggered by the AI
     peer bypass AdmissionController/SessionBudgetManager accounting; upgrade path is
     MediaMTX API reader counts, deferred to the pilot along with per-camera reader
     count and last-denied-peer reporting.
   - Call `_reconcile_direct_feed()` at the end of the `_reconcile_hd_forwarders`
     closure (`app.py:626-634`) — after `_reconcile_hd_forwarders_for_sources`, so
     its `runtime_errors["hd_ai"]` verdicts are not clobbered by
     `_apply_hd_forwarder_state`. That covers policy updates, mqtt reconnect, and
     relay recovery.
   - Watchdog thread mirroring `_local_relay_watchdog` (`app.py:786-811`): restart the
     process if it dies while wanted; 2 s poll via `stop_event.wait(2.0)`; join it in
     the shutdown `finally` (~`app.py:1130-1150`) and stop the process there alongside
     `local_relay_process.stop()`.
4. **State topic (up/down only).** `mqtt_runtime.py` `build_camera_state_payload`
   (line 342): additive key
   ```python
   "directFeed": {
       "requested": str(state_objs.get("desired", {}).get("aiHdDelivery", "cloud")) == "direct",
       "listenerRunning": bool(getattr(state_objs.get("direct_feed_process"), "running", False)),
   },
   ```
   `streamRuntime.lastError` already carries `runtime_errors["hd_ai"]`
   (`mqtt_runtime.py:361,432`), so `direct_peers_missing` etc. reach the hub with no
   further change.
5. Tests:
   - `tests/test_app_policy.py` (mirror the SD-on-demand tests added by 88b3d65 at
     ~line 454: `_FakeForwarder` + `cameras_state` + direct call to
     `_reconcile_hd_forwarders_for_sources`): direct+peers →
     `hd_ai_forwarder.enabled` False and `runtime_errors["hd_ai"] == ""`;
     cloud/absent → True; direct does not touch `sd`/`hd_hevc` outcomes.
   - `tests/test_media_topology.py`:
     `test_direct_delivery_removes_only_cloud_hd_ai_sink` (assert `hd_ai` sink gone,
     `sd`/`hd_source` intact, reason `"direct_delivery"`).
   - `tests/test_mqtt_runtime.py`: payload contains `directFeed` with
     `requested`/`listenerRunning`; absent process → `False`.

Verify:
`python -m unittest tests.test_app_policy tests.test_media_topology tests.test_mqtt_runtime tests.test_local_relay tests.test_config tests.test_production_validate`

Commit:
`git add src/connector_enterprise/app.py src/connector_enterprise/media_topology.py src/connector_enterprise/mqtt_runtime.py tests/test_app_policy.py tests/test_media_topology.py tests/test_mqtt_runtime.py`
`git commit -m "feat(app): serve hd_ai over the tailnet direct feed and stop the cloud sink when direct"`
Commit body notes: dist bundles are stale until `build.py` reruns; feature inert
without policy `aiHdDelivery: "direct"`.

Rollback: `git revert <commit>`. Behavior rollback in the field needs no code:
`aiHdDelivery: "cloud"` (or absent) on the retained policy restores today's cloud
publish on the next reconcile — the spec's per-camera rollback.

---

## Handoffs / not in this track

- Hub track: policy publisher fields, registry `aiHdUrl`, inventory surfacing, the
  vendor-doc addendum, and a `workload-inventory.md` addendum recording the new
  connector-side tailnet server surface (rows 30-31 currently call the tailscale LB
  the only edge ingress; connector-as-server is new).
- Pilot step: per-camera direct reader count + last-denied-peer reporting (requires
  `api: yes` on the tailnet MediaMTX instance + polling `/v3/paths`), the extended
  `tools/product-proof/check-service-client-hd-ai-stream.mjs` direct-mode variant, and
  the Cloud NAT drop verification. No deployment of any kind tonight.
