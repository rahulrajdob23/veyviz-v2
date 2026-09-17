> **SUPERSEDED — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer the target: the viewer discovering ICE servers ad hoc from Google's public STUN with
> coturn as a fallback. Decided end state — STUN, TURN and TURNS all answer on the single fixed
> regional address behind `turn.<env>`, and the route a viewer took is one of seven named values.
> **Not shipped yet:** `deploy/helm/veyviz-hub/values.yaml:1175` still defaults `stun-uris-overlay:
stun:stun.l.google.com:19302`, overridden by neither environment. Do not implement from this plan.

# Web and Mobile Direct Video Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the phone play live video directly from the connector when it can, falling back to our relay when it cannot, and make which path won a measured fact rather than an assertion.

**Architecture:** The signalling service already brokers WebRTC offers, answers and ICE candidates through Redis rooms. It learns a second peer type — the camera's connector — and refuses to introduce anyone whose Keycloak identity lacks permission for that camera. The phone asks for a connector peer first and falls back to today's cloud path; that ordering is native to WebRTC once real candidates exist, so no fallback logic is written. Coturn starts serving STUN alongside TURN, replacing Google's public server.

**Tech Stack:** NestJS (api-gateway, signalling), Next.js BFF (`apps/web/app/web-api`), React Native with `react-native-webrtc` (`apps/mobile`), coturn, Redis.

**Target repository:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1`, branch `codex/product-readiness-integration`.

## Global Constraints

- The **browser path does not change**. No Tailscale, no new install, nothing for a desktop user to do. Web keeps today's cloud WHEP path exactly as it is.
- **Do not touch the cloud MediaMTX configuration or its build gate.** `webrtcLocalUDPAddress: ''` and `webrtcLocalTCPAddress: ''` stay blank, and `tools/deploy/validate-helm-runtime-chart.mjs` keeps rejecting any chart that changes them. This plan never makes the cloud video server a peer.
- Do not run a workspace install. Use `npx pnpm@9.12.3` for per-package commands only.
- `apps/web` tests run with `cd apps/web && npx jest` — 80 suites / 423 tests green. Only `next` is missing, so component-rendering tests cannot run; node-environment specs can.
- `apps/mobile` tests run with `cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"` — 597 passing. Do **not** use `pnpm test` there; it chains a `tsc` that cannot resolve react-navigation in this checkout.
- api-gateway: `npx pnpm@9.12.3 --filter @veyviz/api-gateway test` — 110 suites / 772 tests.
- New user-visible copy needs English and Arabic through the normal copy path. A hardcoded string fails a committed gate.
- Run `npx prettier --write` on every file touched, then confirm `git diff --stat` is the size you expect. The Edit tool writes CRLF into LF files on this host.
- Commit after every task. Never `git add -A`.

---

### Task 1: Record which path won

This is first because nothing after it is provable otherwise. A release build records nothing today about whether a stream went direct or relayed, so any later claim about improving the video path is unfalsifiable. The code already reads WebRTC statistics for another reason, so this is a read of an existing object, not new plumbing.

**Files:**

- Create: `apps/mobile/src/services/mobileWhepRouteTelemetry.ts`
- Create: `apps/mobile/src/services/mobileWhepRouteTelemetry.contract.test.mjs`
- Modify: `apps/mobile/src/services/mobileWhepSessionRuntime.ts`

**Interfaces:**

- Consumes: the `RTCPeerConnection` created at `mobileWhepSessionRuntime.ts:104`.
- Produces: `resolveWhepRoute(stats: RTCStatsReport): WhepRoute` where `WhepRoute = { kind: 'host' | 'srflx' | 'relay' | 'unknown'; localCandidateType: string; remoteCandidateType: string }`.

- [ ] **Step 1: Write the failing test**

```javascript
// apps/mobile/src/services/mobileWhepRouteTelemetry.contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveWhepRoute } from './mobileWhepRouteTelemetry.ts';

function statsReport(entries) {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

test('a relayed session is reported as relayed', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'relay' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'relay');
});

test('a same-network session is reported as host', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'host' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'host');
});

test('a hole-punched session is reported as srflx', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'srflx' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'srflx' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'srflx');
});

test('an unfinished negotiation is unknown, never guessed as direct', () => {
  // Reporting an in-progress pair as "host" would make the change look like it
  // worked on every session that had not yet settled.
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'in-progress',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'host' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'unknown');
});

test('an empty report is unknown', () => {
  assert.equal(resolveWhepRoute(statsReport([])).kind, 'unknown');
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `cd apps/mobile && node --test src/services/mobileWhepRouteTelemetry.contract.test.mjs`
Expected: FAIL — cannot resolve `./mobileWhepRouteTelemetry.ts`.

- [ ] **Step 3: Write the implementation**

```typescript
// apps/mobile/src/services/mobileWhepRouteTelemetry.ts

/**
 * Which route a live session actually took.
 *
 * `relay` costs us internet egress on every byte; `host` and `srflx` cost us
 * nothing. Without this the product cannot tell the difference, so no claim
 * about the video path can be checked. `unknown` is deliberate and must never
 * be collapsed into a direct answer: an unsettled negotiation reported as
 * `host` would make any change look successful.
 */
export type WhepRouteKind = 'host' | 'srflx' | 'relay' | 'unknown';

export type WhepRoute = {
  kind: WhepRouteKind;
  localCandidateType: string;
  remoteCandidateType: string;
};

const UNKNOWN_ROUTE: WhepRoute = {
  kind: 'unknown',
  localCandidateType: '',
  remoteCandidateType: '',
};

export function resolveWhepRoute(stats: Map<string, Record<string, unknown>>): WhepRoute {
  if (!stats || typeof stats.forEach !== 'function') return UNKNOWN_ROUTE;

  let succeededPair: Record<string, unknown> | null = null;
  stats.forEach((entry) => {
    if (entry?.type === 'candidate-pair' && entry?.state === 'succeeded') {
      succeededPair = entry;
    }
  });
  if (!succeededPair) return UNKNOWN_ROUTE;

  const local = stats.get(String(succeededPair.localCandidateId ?? ''));
  const remote = stats.get(String(succeededPair.remoteCandidateId ?? ''));
  const localType = String(local?.candidateType ?? '');
  const remoteType = String(remote?.candidateType ?? '');
  if (!localType || !remoteType) return UNKNOWN_ROUTE;

  // Either end relaying means the whole session is relayed and billed.
  const kind: WhepRouteKind =
    localType === 'relay' || remoteType === 'relay'
      ? 'relay'
      : localType === 'host' && remoteType === 'host'
        ? 'host'
        : 'srflx';

  return { kind, localCandidateType: localType, remoteCandidateType: remoteType };
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd apps/mobile && node --test src/services/mobileWhepRouteTelemetry.contract.test.mjs`
Expected: PASS, 5 tests.

- [ ] **Step 5: Report the route once the connection settles**

In `mobileWhepSessionRuntime.ts`, after the peer connection reaches a connected state, read its statistics and log the route with the camera id and the time from session start to first connected state. Follow the logging helper already used in that file — read it before writing, and do not introduce a second logging mechanism.

- [ ] **Step 6: Run the whole mobile contract suite**

Run: `cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"`
Expected: `602 pass, 0 fail` (597 + 5 new).

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/services/mobileWhepRouteTelemetry.ts apps/mobile/src/services/mobileWhepRouteTelemetry.contract.test.mjs apps/mobile/src/services/mobileWhepSessionRuntime.ts
git commit -m "feat(mobile): record whether a live session went direct or relayed"
```

---

### Task 2: Serve STUN from our own relay

`apps/web/app/web-api/live/client/credentials/route.ts` hands every client `stun:stun.l.google.com:19302`. Coturn is already running and the same daemon serves STUN, so this removes a dependency on a free third-party service with no SLA, and stops sending customer IP addresses to Google. This is a self-contained change and can land independently of everything else.

**Files:**

- Modify: `apps/web/app/web-api/live/client/credentials/route.ts:29-45`
- Create: `apps/web/lib/live/ice-servers.ts`
- Create: `apps/web/lib/live/ice-servers.spec.ts`
- Modify: `deploy/k8s/base/live-video/turn/workload.yaml` (confirm the STUN listener is enabled and the port is exposed)

**Interfaces:**

- Consumes: `turnExternalIp`, and the credential pair produced by `createTurnCredentials`.
- Produces: `buildIceServers(input: { turnExternalIp: string; username: string; credential: string }): RTCIceServer[]`.

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/lib/live/ice-servers.spec.ts
import { buildIceServers } from './ice-servers';

describe('buildIceServers', () => {
  const input = { turnExternalIp: '34.14.194.77', username: 'u', credential: 'c' };

  it('offers our own STUN, never a third party', () => {
    const servers = buildIceServers(input);
    const urls = servers.flatMap((server) => server.urls as string[]);

    // Google's public STUN has no SLA and sees the IP address of every viewer.
    expect(urls.some((url) => url.includes('google'))).toBe(false);
    expect(urls).toContain('stun:34.14.194.77:3478');
  });

  it('offers TURN over both UDP and TCP', () => {
    const urls = buildIceServers(input).flatMap((server) => server.urls as string[]);

    expect(urls).toContain('turn:34.14.194.77:3478?transport=udp');
    expect(urls).toContain('turn:34.14.194.77:3478?transport=tcp');
  });

  it('refuses to emit a TURN entry with no credential', () => {
    // A TURN URL with an empty credential fails at connection time with a
    // generic ICE failure, which reads to an operator as "the network is bad".
    expect(() => buildIceServers({ ...input, credential: '' })).toThrow(/credential/i);
  });
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `cd apps/web && npx jest lib/live/ice-servers.spec.ts`
Expected: FAIL — cannot find module `./ice-servers`.

- [ ] **Step 3: Write the implementation**

```typescript
// apps/web/lib/live/ice-servers.ts

/**
 * The ICE server list handed to every viewer.
 *
 * STUN comes from our own coturn rather than Google's public server: that
 * service has no SLA, and every viewer's IP address would otherwise be
 * disclosed to a third party for no benefit. coturn already answers STUN on
 * the same port it answers TURN, so this costs nothing to run.
 */
export type IceServerInput = {
  turnExternalIp: string;
  username: string;
  credential: string;
};

export function buildIceServers(input: IceServerInput): RTCIceServer[] {
  const host = input.turnExternalIp?.trim();
  if (!host) {
    throw new Error('buildIceServers requires a TURN host');
  }
  if (!input.credential?.trim() || !input.username?.trim()) {
    // Failing here is loud. Emitting the entry anyway produces a generic ICE
    // failure at connection time that reads as a bad customer network.
    throw new Error('buildIceServers requires a TURN username and credential');
  }

  return [
    { urls: [`stun:${host}:3478`] },
    {
      urls: [`turn:${host}:3478?transport=udp`, `turn:${host}:3478?transport=tcp`],
      username: input.username,
      credential: input.credential,
    },
  ];
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd apps/web && npx jest lib/live/ice-servers.spec.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Use it in the credentials route**

Replace the inline `iceServers` array in `route.ts` with a call to `buildIceServers`. Keep the existing `createTurnCredentials` / fallback-credential logic exactly as it is — only the list construction moves.

- [ ] **Step 6: Confirm coturn answers STUN**

Read `deploy/k8s/base/live-video/turn/workload.yaml`. coturn answers STUN on its TURN listener by default; confirm no flag disables it and that 3478 is exposed for both UDP and TCP. If a change is needed, make it here and note it in the commit — **do not** remove the deliberate omission of `10.0.0.0/8` from the denied peer ranges. A committed gate fails the build if that omission is "tidied up", because the cloud video server's address is a private `10.x` address the relay must still reach.

- [ ] **Step 7: Run the web suite**

Run: `cd apps/web && npx jest`
Expected: `81 suites / 426 tests` (80 + 1 new suite, 423 + 3 new tests).

- [ ] **Step 8: Commit**

```bash
git add apps/web/lib/live/ice-servers.ts apps/web/lib/live/ice-servers.spec.ts "apps/web/app/web-api/live/client/credentials/route.ts"
git commit -m "feat(live): serve STUN from our own relay instead of Google's"
```

---

### Task 3: Let signalling introduce a connector peer

The signalling service already carries offers, answers and ICE candidates through Redis rooms. It gains a second peer type. The authorisation check is the part that matters: it is what Hikvision got wrong, and it is what makes this design defensible.

**Files:**

- Create: `services/signaling/src/connector-peer-authority.ts`
- Create: `services/signaling/src/connector-peer-authority.spec.ts`
- Modify: `services/signaling/src/index.ts`

**Interfaces:**

- Consumes: the existing Keycloak verification in `keycloak-tenant-verifier.ts` and the room handling in `index.ts`.
- Produces: `resolveConnectorPeer(input: { tenantId: string; cameraId: string; principalPermissions: string[] }): ConnectorPeerDecision` where `ConnectorPeerDecision = { allowed: true; room: string } | { allowed: false; reason: string }`.

- [ ] **Step 1: Write the failing test**

```typescript
// services/signaling/src/connector-peer-authority.spec.ts
import { resolveConnectorPeer } from './connector-peer-authority.js';

describe('resolveConnectorPeer', () => {
  const base = {
    tenantId: 'kgf-studio',
    cameraId: 'cam-01',
    principalPermissions: ['live.streams.read'],
  };

  it('introduces a principal who may read live streams', () => {
    const decision = resolveConnectorPeer(base);
    expect(decision).toEqual({ allowed: true, room: 'connector:kgf-studio:cam-01' });
  });

  it('refuses a principal without the permission', () => {
    const decision = resolveConnectorPeer({ ...base, principalPermissions: [] });
    expect(decision).toEqual({ allowed: false, reason: 'permission_denied' });
  });

  it('refuses when the tenant is missing', () => {
    // A blank tenant would build the room name "connector::cam-01", which two
    // different tenants could both land in.
    const decision = resolveConnectorPeer({ ...base, tenantId: '  ' });
    expect(decision).toEqual({ allowed: false, reason: 'tenant_required' });
  });

  it('refuses when the camera is missing', () => {
    const decision = resolveConnectorPeer({ ...base, cameraId: '' });
    expect(decision).toEqual({ allowed: false, reason: 'camera_required' });
  });

  it('refuses a camera id that would escape the room namespace', () => {
    const decision = resolveConnectorPeer({ ...base, cameraId: 'cam-01:*' });
    expect(decision).toEqual({ allowed: false, reason: 'camera_invalid' });
  });
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx pnpm@9.12.3 --filter @veyviz/signaling test -- --runTestsByPath src/connector-peer-authority.spec.ts`
Expected: FAIL — cannot find module `./connector-peer-authority.js`.

- [ ] **Step 3: Write the implementation**

```typescript
// services/signaling/src/connector-peer-authority.ts

/**
 * Decides whether a signed-in principal may be introduced to a camera's
 * connector.
 *
 * This is the check the vendors got wrong. Hikvision's rendezvous authenticated
 * a device serial; ours authenticates a logged-in human against the one camera
 * they asked for. Nothing here touches media -- it only decides whether two
 * peers are allowed to learn about each other.
 */
export type ConnectorPeerDecision =
  | { allowed: true; room: string }
  | { allowed: false; reason: string };

const LIVE_READ_PERMISSION = 'live.streams.read';
// Room names are colon-delimited, so an identifier carrying a colon or a glob
// could address another tenant's room.
const SAFE_IDENTIFIER = /^[A-Za-z0-9._-]+$/;

export function resolveConnectorPeer(input: {
  tenantId: string;
  cameraId: string;
  principalPermissions: string[];
}): ConnectorPeerDecision {
  const tenantId = (input.tenantId ?? '').trim();
  const cameraId = (input.cameraId ?? '').trim();

  if (!tenantId) return { allowed: false, reason: 'tenant_required' };
  if (!cameraId) return { allowed: false, reason: 'camera_required' };
  if (!SAFE_IDENTIFIER.test(tenantId)) return { allowed: false, reason: 'tenant_invalid' };
  if (!SAFE_IDENTIFIER.test(cameraId)) return { allowed: false, reason: 'camera_invalid' };

  const permissions = Array.isArray(input.principalPermissions) ? input.principalPermissions : [];
  if (!permissions.includes(LIVE_READ_PERMISSION)) {
    return { allowed: false, reason: 'permission_denied' };
  }

  return { allowed: true, room: `connector:${tenantId}:${cameraId}` };
}
```

Confirm `LIVE_READ_PERMISSION` against `libs/shared/src/domain/permission-catalog.ts` before committing. If the live-read permission is spelled differently there, use the catalogue's spelling — do not invent one.

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx pnpm@9.12.3 --filter @veyviz/signaling test -- --runTestsByPath src/connector-peer-authority.spec.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Wire it into the offer path**

In `index.ts`, where an offer is routed to a room, accept a `peerType` of `connector` and call `resolveConnectorPeer` before joining. On a refusal, return the reason and **do not create the room** — creating it and then rejecting the offer leaks whether that camera exists.

- [ ] **Step 6: Run the signalling suite**

Run: `npx pnpm@9.12.3 --filter @veyviz/signaling test`
Expected: all pass, count up by 5.

- [ ] **Step 7: Commit**

```bash
git add services/signaling/src/connector-peer-authority.ts services/signaling/src/connector-peer-authority.spec.ts services/signaling/src/index.ts
git commit -m "feat(signaling): introduce a camera's connector, only to a principal who may read it"
```

---

### Task 4: Ask for the connector first, fall back to the cloud

**Files:**

- Modify: `apps/mobile/src/services/mobileWhepSessionRuntime.ts`
- Create: `apps/mobile/src/services/mobileLivePathSelection.ts`
- Create: `apps/mobile/src/services/mobileLivePathSelection.contract.test.mjs`

**Interfaces:**

- Consumes: `resolveWhepRoute` from Task 1; the signalling connector peer from Task 3.
- Produces: `selectLivePath(input: { connectorPeerAvailable: boolean; connectorAttemptFailed: boolean }): 'connector' | 'cloud'`.

- [ ] **Step 1: Write the failing test**

```javascript
// apps/mobile/src/services/mobileLivePathSelection.contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import { selectLivePath } from './mobileLivePathSelection.ts';

test('prefers the connector when one is available', () => {
  assert.equal(
    selectLivePath({ connectorPeerAvailable: true, connectorAttemptFailed: false }),
    'connector',
  );
});

test('falls back to the cloud when the connector attempt failed', () => {
  assert.equal(
    selectLivePath({ connectorPeerAvailable: true, connectorAttemptFailed: true }),
    'cloud',
  );
});

test('uses the cloud when no connector peer exists', () => {
  assert.equal(
    selectLivePath({ connectorPeerAvailable: false, connectorAttemptFailed: false }),
    'cloud',
  );
});

test('never returns connector after a failure, even if one is available', () => {
  // Retrying the connector after it just failed produces a visible stall on
  // every play, which reads to an operator as "the camera is broken".
  assert.equal(
    selectLivePath({ connectorPeerAvailable: true, connectorAttemptFailed: true }),
    'cloud',
  );
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `cd apps/mobile && node --test src/services/mobileLivePathSelection.contract.test.mjs`
Expected: FAIL — cannot resolve `./mobileLivePathSelection.ts`.

- [ ] **Step 3: Write the implementation**

```typescript
// apps/mobile/src/services/mobileLivePathSelection.ts

/**
 * Which peer to play from.
 *
 * Deliberately tiny and deliberately not a retry loop: WebRTC already tries
 * local, then hole-punched, then relayed candidates in that order once real
 * candidates exist. This only decides which PEER to negotiate with, and falls
 * back once. Retrying the connector after it has just failed stalls playback on
 * every attempt, which an operator reads as a broken camera.
 */
export type LivePath = 'connector' | 'cloud';

export function selectLivePath(input: {
  connectorPeerAvailable: boolean;
  connectorAttemptFailed: boolean;
}): LivePath {
  if (!input.connectorPeerAvailable) return 'cloud';
  if (input.connectorAttemptFailed) return 'cloud';
  return 'connector';
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd apps/mobile && node --test src/services/mobileLivePathSelection.contract.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Use it in the session runtime**

In `mobileWhepSessionRuntime.ts`, ask signalling for a connector peer, call `selectLivePath`, and negotiate with the chosen peer. On a connector failure, set `connectorAttemptFailed` and re-select once. Report the resulting route through the Task 1 telemetry so the fallback is visible in the numbers.

- [ ] **Step 6: Run the mobile contract suite**

Run: `cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"`
Expected: `606 pass, 0 fail`.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/services/mobileLivePathSelection.ts apps/mobile/src/services/mobileLivePathSelection.contract.test.mjs apps/mobile/src/services/mobileWhepSessionRuntime.ts
git commit -m "feat(mobile): play from the connector when possible, fall back to the cloud once"
```

---

### Task 5: Cap relayed sessions

Direct sessions cost us nothing and stay uncapped. Relayed sessions get a limit, and the limit is expressed as an expiry the connector already understands — `viewer_hd_expires_at_ms` for HD and the `viewer_sd_expires_at_ms` added by the connector plan for SD.

**Files:**

- Modify: `services/api-gateway/src/api/mobile/mobile-live.service.ts`
- Modify: `services/api-gateway/src/api/mobile/mobile-live.service.spec.ts`

**Interfaces:**

- Consumes: the route reported by Task 1.
- Produces: a lease expiry on the session response — HD 3 minutes, SD 5 minutes — set only when the route is `relay`.

- [ ] **Step 1: Write the failing test**

```typescript
// append to services/api-gateway/src/api/mobile/mobile-live.service.spec.ts

describe('relay session caps', () => {
  it('caps a relayed HD session at three minutes', () => {
    const lease = service.resolveViewerLease({ route: 'relay', quality: 'hd', nowMs: 1_000 });
    expect(lease.expiresAtMs).toBe(1_000 + 3 * 60 * 1_000);
  });

  it('caps a relayed SD session at five minutes', () => {
    const lease = service.resolveViewerLease({ route: 'relay', quality: 'sd', nowMs: 1_000 });
    expect(lease.expiresAtMs).toBe(1_000 + 5 * 60 * 1_000);
  });

  it('does not cap a direct session', () => {
    // A direct session costs us nothing. Capping it would make the cheaper path
    // feel worse than the expensive one.
    const lease = service.resolveViewerLease({ route: 'host', quality: 'hd', nowMs: 1_000 });
    expect(lease.expiresAtMs).toBeNull();
  });

  it('caps an unknown route, because unknown may be relayed', () => {
    const lease = service.resolveViewerLease({ route: 'unknown', quality: 'sd', nowMs: 1_000 });
    expect(lease.expiresAtMs).toBe(1_000 + 5 * 60 * 1_000);
  });
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-live.service.spec.ts`
Expected: FAIL — `service.resolveViewerLease is not a function`.

- [ ] **Step 3: Write the implementation**

```typescript
  /**
   * How long a viewer session may run.
   *
   * Only the relayed path is capped: every byte of it is billed as internet
   * egress, and a forgotten tab is otherwise an open tap. A direct session
   * costs nothing, so capping it would make the cheap path feel worse than the
   * expensive one. An unknown route is treated as relayed, because assuming
   * "direct" on an unsettled negotiation is how an uncapped relay session gets
   * created.
   */
  resolveViewerLease(input: {
    route: 'host' | 'srflx' | 'relay' | 'unknown'
    quality: 'sd' | 'hd'
    nowMs: number
  }): { expiresAtMs: number | null } {
    if (input.route === 'host' || input.route === 'srflx') {
      return { expiresAtMs: null }
    }
    const minutes = input.quality === 'hd' ? 3 : 5
    return { expiresAtMs: input.nowMs + minutes * 60 * 1_000 }
  }
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/api/mobile/mobile-live.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Mutation-prove the cap**

Change the direct branch to return a cap as well. Re-run; `does not cap a direct session` must fail. Restore and re-run to green. Record both outputs in the commit message.

- [ ] **Step 6: Run the api-gateway suite**

Run: `npx pnpm@9.12.3 --filter @veyviz/api-gateway test`
Expected: `110 suites / 776 tests`.

- [ ] **Step 7: Commit**

```bash
git add services/api-gateway/src/api/mobile/mobile-live.service.ts services/api-gateway/src/api/mobile/mobile-live.service.spec.ts
git commit -m "feat(mobile-api): cap relayed viewer sessions, leave direct ones uncapped"
```

---

## Verification before handing over

```bash
npx pnpm@9.12.3 --filter @veyviz/api-gateway test    # expect 110 suites / 776 tests
npx pnpm@9.12.3 --filter @veyviz/signaling test      # expect prior count + 5
cd apps/web && npx jest                              # expect 81 suites / 426 tests
cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"   # expect 606
npx pnpm@9.12.3 run contracts:check
npx pnpm@9.12.3 run check:i18n
```

## What this plan deliberately does not do

- **No browser change beyond the STUN swap.** Web keeps today's cloud path.
- **No Tailscale on any device.**
- **No change to the cloud MediaMTX config or its build gate.**
- **No transcoding.**

## Known gap this plan does not close

Whether a phone can actually reach a connector across two home routers is unmeasured. Industry experience puts hole-punching success at roughly 80–90%, with carrier-grade NAT accounting for most of the rest — but our own number is unknown until Task 1 has run in the field for a while. Do not quote a saving until it has. Task 1 exists precisely so that the answer arrives as data rather than as an argument.
