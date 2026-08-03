# Connector DNS fix — gap closure report

Repo: `E:/Quadbridge/Veyviz/connector_sd_on_demand` (branch `sd_on_demand`, HEAD `082605d`)
**Nothing committed.** Hub monorepo untouched.
Gates: **306 passed, 6 skipped** (all 6 are Windows-host platform skips, pre-existing).

---

## Pre-existing state on arrival

Three earlier runs were stopped mid-flight; their **code edits survived on disk**, their reports did not.
`git status --short` on arrival:

```
 M dist/linux-amd64-0.1.0.tar.gz
 M dist/linux-arm64-0.1.0.tar.gz
 M dist/windows-operator-0.1.0.zip
 M linux/prepare-tailscale-dns.sh
 M src/connector_enterprise/tailscale.py
 M tests/test_linux_bundle_build.py
?? tests/test_prepare_tailscale_dns.py
 (+ *.pyc noise)
```

So defects 2, 3 and the four "also fix" items were already edited on disk. My job was to
**verify each one against the code**, rebuild the artifacts I could not trust, close what
was still open, and produce the report that was lost three times.

---

## Defect 1 — shipped bundles do not contain the fix — **FIXED**

### Root cause (confirmed, and worse than reported)

`git show 082605d --stat` shows the commit *did* change `build.py` to package both new files:

```python
LINUX_APP_ONLY_BUNDLE_PATHS = ("prepare-tailscale-dns.sh",)
LINUX_SYSTEMD_BUNDLE_PATHS = LINUX_TEXT_BUNDLE_PATHS[3:] + ("veyviz-connector-network.service",)
```

The build script was **correct at that commit**. What was never done is rerunning it — the
committed `dist/*.tar.gz` were stale artifacts predating the script change.

**Additional finding, not in the brief:** the stale tarball's `install.sh` also lacked
`NETWORK_SERVICE_FILE` entirely. Commit `082605d` added three lines to `linux/install.sh`
(declare the unit path, `install_if_different` it, `verify_registered_unit` it). So the
released bundle not only omitted the two files — its installer had **no code to install or
enable the preflight unit even if the files had been present**. Both halves are now shipped.

### What I did

Used the repo's own script, `python build.py` (never hand-assembled). Rebuilt twice — once
on arrival, once after the `TimeoutStartSec` change below.

```
Built bundle: ...\dist\linux-amd64-0.1.0.tar.gz
Built bundle: ...\dist\linux-arm64-0.1.0.tar.gz
Built bundle: ...\dist\windows-operator-0.1.0.zip
```

Verified independently of the test suite, both arches:

```
=== linux-amd64-0.1.0.tar.gz (29,140,697 bytes) ===
  opt/veyviz-connector/prepare-tailscale-dns.sh           mode=o755 size=4200 match=True CR=False
  etc/systemd/system/veyviz-connector-network.service     mode=o666 size=301  match=True CR=False
=== linux-arm64-0.1.0.tar.gz (30,857,423 bytes) ===
  opt/veyviz-connector/prepare-tailscale-dns.sh           mode=o755 size=4200 match=True CR=False
  etc/systemd/system/veyviz-connector-network.service     mode=o666 size=301  match=True CR=False
```

`prepare-tailscale-dns.sh` ships **0755** (build.py's `_tarinfo_filter_factory` +
`_assert_archive_executables` enforce it), content byte-identical to source, LF-normalized.
Rebuilt `install.sh` in the bundle confirmed to carry all three network-unit lines (10, 85, 93).

### The guard against this recurring

`tests/test_linux_bundle_build.py::ShippedLinuxBundleTests` (left by a prior run) compares
every shipped `linux/` file in `dist/` byte-for-byte against source. **I mutation-proved it**
rather than trusting a green tick — restored the stale committed tarball, ran the guard:

```
E  AssertionError: ... != ...
E  Diff is 4585 characters long. ... : linux-arm64/opt/veyviz-connector/install.sh
   does not match linux/install.sh: rerun `python build.py`
FAILED tests/test_linux_bundle_build.py::ShippedLinuxBundleTests::test_released_tarballs_...
```

It genuinely fails on a stale tarball, and its failure message names the fix. Rebuilt tarball restored afterwards.

**One thing I checked and was wrong about first:** I initially flagged this test as broken,
because a `read_bytes()` comparison showed `enterprise.service` shipped ≠ source. That was my
check that was wrong, not the test. Most `linux/` files are CRLF in this Windows checkout and
`build.py::_copy_linux_text` deliberately normalizes to LF; the test uses `read_text()`, whose
universal-newline translation is platform-independent, so it compares LF to LF correctly on
Linux and Windows alike. No change made. Recording it because it is exactly the kind of
"fix" that would have introduced a defect.

---

## Defect 2 — dead `_ensure_magicdns` — **WIRED IN** (not deleted)

### Decision and justification

Wired in, and the two helpers deleted. Reasoning taken from the code, not the commit message:

- `_can_configure_dns()` was `os.geteuid() == 0`. The connector service runs as
  `User=veyviz` / `Group=veyviz` with `NoNewPrivileges=true`
  (`linux/veyviz-connector-enterprise.service:9-10,20`). So that predicate is **always False
  on the service path** — `_try_enable_dns` was not merely uncalled, it was unreachable in
  the only context that matters. Deleting it removes a decoy, not a capability.
- The privileged half already exists and is better: the preflight unit runs as root
  (`Type=oneshot`, no `User=`) and does `tailscale set --accept-dns=true` *plus* the
  NetworkManager repair the Python code could never do.
- What was worth keeping is the **reporting** half, so the service says why it is failing
  instead of dying on a bare `getaddrinfo` error.

So the split is now: **preflight repairs (root), service reports (unprivileged).** The
docstring in `tailscale.py:71-76` states that division so nobody re-adds the root path.

### It genuinely runs on the service path — traced end to end

This was the part worth verifying, since wiring into a function that itself only runs under
`validate` would have been theatre:

- `main.py:40-44` `run` → `app.py:141 run()` → `app.py:158 ensure_tailscale_ready(settings, logger, ...)`
- `ensure_tailscale_ready` calls `_ensure_magicdns` at **both** exits: `:28` (already joined —
  the common boot case) and `:59` (after a fresh join).
- On failure it logs `tailscale_magicdns_unavailable` at level 40 and raises `tailnet_dns_error(host)`.
- `app.py:176-183` catches, sets `tailscaleState="failed"` and `lastError=str(exc)` into the
  provisioning state file, then re-raises.

**This resolves the note in the brief.** `verify_mqtt_endpoint`'s improved DNS error
(`network_checks.py:91`) is indeed still reachable only from the `validate` subcommand
(`main.py:76`). But the *same* error object — `tailnet_dns_error(host)`, the one naming
`tailscale set --accept-dns=true` — is now raised from the service run path too, via
`tailscale.py:94`. So it reaches **journalctl** (ERROR log + the exception propagating out of
`main.py run`) **and the hub** (`lastError` in provisioning state). I did not additionally
call `verify_mqtt_endpoint` from `run`: it opens a TCP connection, which is a different and
heavier check than the resolution question at hand, and would duplicate the failure.

---

## Defect 3 — silent boot race — **FIXED (bounded poll, then explicit failure)**

`linux/prepare-tailscale-dns.sh:8-47`. `After=tailscaled.service` means the process started,
not that the tailnet converged, and no systemd ordering directive can express convergence —
so polling in the script is the only honest option. Bounded, never unbounded:

- `READY_TIMEOUT_SEC="${CONNECTOR_TAILSCALE_READY_TIMEOUT_SEC:-120}"`, deadline computed once,
  `sleep 2` between probes.
- On timeout the outcome is **split by cause**, which matters:
  - `NeedsLogin | NeedsMachineAuth | NoState | Stopped` → **exit 0** with a message. This host
    has never been enrolled; blocking startup would prevent the connector completing enrollment.
  - anything else (incl. `Starting`, unreachable) → **exit 1**, `"tailscaled did not reach
    Running within ${READY_TIMEOUT_SEC}s (last state: ...)"`.
- exit 1 is load-bearing: `veyviz-connector-network.service` has
  `Before=veyviz-connector-enterprise.service` and the enterprise unit has
  `Requires=veyviz-connector-network.service`, so a failed preflight **blocks the connector**
  rather than letting it start into a broken resolver. Fail-closed.

Covered by the new `tests/test_prepare_tailscale_dns.py` (4 cases, fake `tailscale` on PATH):
never converges → exit 1; unreachable → exit 1; `NeedsLogin` → exit 0 defers to enrollment;
`Running` → exit 0 proceeds.

### The one thing still open here, which I fixed — `TimeoutStartSec`

**This was a real residual defect and is the only change I authored myself.** A 120s poll
(plus up to 10s of `getent` retries plus nmcli work) sits under systemd's default
`DefaultTimeoutStartSec=90s`. systemd would SIGTERM the preflight *before* it could print its
own explanation — the unit still fails closed, but the operator gets a generic timeout instead
of "tailscaled did not reach Running", which defeats the entire point of this defect's fix.

`linux/veyviz-connector-network.service` now sets `TimeoutStartSec=300`, with a comment
naming the arithmetic so nobody lowers one without the other.

---

## The four "also fix" items — all four already fixed on disk; verified, not assumed

| Item | State | Where |
|---|---|---|
| `:23` hard `python3` dep under `set -euo pipefail` | **Fixed** | `:55-64` — prefers the connector's own `$APP_ROOT/.venv/bin/python`, falls back to system `python3`, and fails with an explicit message naming both paths if neither exists. No longer refuses to start over an unrelated missing interpreter. |
| `:58`/`:59` nmcli failures swallowed by `\|\| true` | **Fixed** | `:108-113` — both `nmcli connection modify` and `nmcli device reapply` are now `if ! ...; then echo ... >&2; fi`, naming the connection/device that failed. |
| `:49` first active connection only | **Fixed** | `:92-116` — enumerates every active connection via `nmcli -t -f NAME,DEVICE connection show --active`, excluding `lo` and `tailscale0`, and repairs each. A dual-homed Pi no longer gets an arbitrary one fixed. |
| `:53-56` re-prepend without dedupe | **Fixed** | `:102-107` — reads current DNS, strips any prior copy of `100.100.100.100` with `grep -vxF`, then prepends exactly one. Idempotent across repeated failing runs. |

Two further things I checked while verifying these, and deliberately left alone:

- `:49 tailscale set --accept-dns=true ... || echo` still tolerates failure. **Correct as-is** —
  it is best-effort repair, and the authoritative verdict is the `getent` check at `:85` and the
  hard failure at `:119-126`. Making it fatal would break hosts where DNS is already fine.
- The `set -euo pipefail` interaction: every command substitution that can legitimately fail
  (`backend_state`, the nmcli reads, the `grep -vxF` that returns 1 on no match) is terminated
  with `|| true` inside the substitution. Checked deliberately, because under `pipefail` a bare
  failing pipeline in an assignment kills the script. No change needed.
- The nmcli block only runs **after** `getent` has already failed (`:85-87` exits 0 on success),
  so a healthy host's network config is never mutated.

---

## Files changed (uncommitted)

```
 M dist/linux-amd64-0.1.0.tar.gz          rebuilt via `python build.py`
 M dist/linux-arm64-0.1.0.tar.gz          rebuilt via `python build.py`
 M dist/windows-operator-0.1.0.zip        rebuilt via `python build.py` (same run)
 M linux/prepare-tailscale-dns.sh         bounded poll + 4 "also fix" items   [prior run]
 M linux/veyviz-connector-network.service TimeoutStartSec=300                 [mine]
 M src/connector_enterprise/tailscale.py  _ensure_magicdns wired, helpers deleted [prior run]
 M tests/test_linux_bundle_build.py       ShippedLinuxBundleTests stale guard  [prior run]
?? tests/test_prepare_tailscale_dns.py    4 boot-race cases                    [prior run]
```

`build.py` itself is **unmodified** — it was already correct at `082605d`.

---

## Verbatim gate output

```
$ python -m pytest tests/ -q -rs

=========================== short test summary info ===========================
SKIPPED [1] tests\test_identity.py:230: cryptography is not installed or filesystem semantics differ on the Windows validation host
SKIPPED [1] tests\test_identity.py:188: cryptography is not installed or filesystem semantics differ on the Windows validation host
SKIPPED [1] tests\test_identity.py:205: cryptography is not installed or filesystem semantics differ on the Windows validation host
SKIPPED [1] tests\test_identity.py:442: POSIX mode bits do not exist on Windows
SKIPPED [1] tests\test_local_relay.py:383: POSIX mode bits are not implemented on Windows
SKIPPED [1] tests\test_local_relay.py:401: POSIX mode bits are not implemented on Windows
306 passed, 6 skipped, 26 subtests passed in 19.45s
```

All 6 skips are Windows-host platform skips (`cryptography` absent, POSIX mode bits), unrelated
to this work and present before it. Python 3.14.3, pytest 9.1.1.

```
$ python build.py
Built bundle: E:\Quadbridge\Veyviz\connector_sd_on_demand\dist\linux-amd64-0.1.0.tar.gz
Built bundle: E:\Quadbridge\Veyviz\connector_sd_on_demand\dist\linux-arm64-0.1.0.tar.gz
Built bundle: E:\Quadbridge\Veyviz\connector_sd_on_demand\dist\windows-operator-0.1.0.zip
```

---

## Left alone deliberately

- **`build.py`** — already correct at `082605d`; the artifacts were stale, not the script.
- **`ShippedLinuxBundleTests` byte comparison** — looked wrong, is right (see Defect 1).
- **`verify_mqtt_endpoint` not called from `run`** — the improved error already reaches the run
  path via `_ensure_magicdns`; adding the TCP-connect check would duplicate the failure with a
  heavier probe.
- **`tailscale set --accept-dns=true` tolerating failure** — best-effort by design, with a hard
  verdict downstream.
- **`veyviz-connector-network.service` ordering** (`After=tailscaled.service`) — unchanged on
  purpose; convergence is not expressible in systemd ordering, which is why the poll exists.
- **`.pyc` churn** — build/test byproducts, not edits.

## Residual / not proven here

- **Nothing was run on real hardware.** Every claim above is from source, the test suite, and
  archive inspection on a Windows host. The bash preflight is exercised against a *fake*
  `tailscale` binary; `nmcli`, `getent` and systemd unit behaviour are **not** covered by any
  test and remain unproven outside the operator's Pi.
- `TimeoutStartSec=300` is reasoned from systemd's documented 90s default, not measured against
  the operator's actual `DefaultTimeoutStartSec`.
- The operator must still **reinstall from the rebuilt tarball** for any of this to reach a site;
  the fix is in `dist/` now, but uncommitted and unpublished.
