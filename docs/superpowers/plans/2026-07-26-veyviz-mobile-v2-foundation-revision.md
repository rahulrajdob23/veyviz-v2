# Veyviz Mobile v2 — Foundation Revision

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` or
> `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Status:** This document **supersedes and extends** `2026-07-26-veyviz-mobile-v2-foundation.md`.
Where the two disagree, this one wins. It closes the defects found by four independent plan reviews.

**Read first:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`. It is
authoritative for every payload and runtime behaviour, and its rules bind every task here.

**Goal:** Build the shared foundation the five feature plans actually need — a services seam, real
capability resolution, human name resolution, a working biometric gate, a collision-free tab
registry, and a resource layer whose states are reachable — so that Batch 2 can run in parallel
without colliding and without inventing the same missing pieces five different ways.

## Why this exists

The reviews found one root cause with three faces:

1. **Invented interfaces.** Seven payload/runtime assumptions contradicted the source. Closed by the
   ground-truth document and the corrections below.
2. **No integration seam.** Five feature plans consume `api`, `session`, media runtimes and
   permissions that _no plan produced_, and all five modify `AppTabs.tsx` and `RedesignV2App.tsx`.
   Closed by R1 and R6.
3. **Tests that certify what the product does not do.** Fakes that behave unlike the real dependency
   — the biometric store being the archetype. Closed by the composed-pair rule in the ground truth
   and by R4.

## Ordering

R1 → R2 → R3 → R4 → R5 → R6 → R7 → R8, strictly serial. **No Batch-2 plan may start until R8 is
complete.** These tasks all touch shared files; running them in parallel reproduces the collision
this revision exists to remove.

---

## Task R0: Remove the shared-file collisions

**Files:**

- Modify: `apps/mobile/package.json`
- Delete steps: every "Append the test path to the `test` script" step in all seven plans

- [ ] **Step 1: Replace the enumerated test list with a glob**

  The `test` script is a single ~2,400-character line naming 31 files. Twenty-eight tasks across seven
  plans append to it, guaranteeing line-level conflicts whose likely resolution silently drops a test
  registration — invisible, because the suite still goes green.

  Glob patterns in `node --test` positional arguments require **Node 22+**. `package.json` declares `engines.node: ">=20.10.0"` and there is no `.nvmrc`, so on Node 20 the quoted pattern is treated as a literal path and the whole suite errors. Bump `engines.node` to `>=22` and add a `.nvmrc`, or use `node --test src plugins tools` which works on 20. Replace the file list with:

```json
"test": "node tools/checkV2Tokens.mjs && node --test \"src/**/*.contract.test.mjs\" \"plugins/*.contract.test.mjs\" \"tools/*.contract.test.mjs\" && tsc --noEmit --lib \"ES2022,DOM\""
```

- [ ] **Step 2: Verify it discovers at least the previous set**

  Run: `cd apps/mobile && pnpm run test`
  `node --test` reports tests, suites, pass and fail — not a file count — so count the files
  directly first:

```bash
node -e "const {globSync}=require('node:fs');console.log(globSync(['src/**/*.contract.test.mjs','plugins/*.contract.test.mjs','tools/*.contract.test.mjs']).length)"
```

Expected: **≥ 31** files, then `pnpm run test` passes. The glob discovers five suites that were
never registered (`mobileAlertAcknowledgementRuntime`, `mobileLnprTriageRuntime`,
`mobileLnprPresentation`, `mobileReportDeliveryPresentation`, `SettingsFailureStitch`). If any of
them fails, fix or quarantine it in a separate commit — do not weaken the glob to hide it.

- [ ] **Step 3: Strike the registration steps**

  In all seven plans, every step reading "Append the test path to the `test` script" is now void.
  Contract tests are discovered automatically. This removes 28 writers from one file.

- [ ] **Step 4: Create the boundary baseline tag**

```bash
git tag veyviz-v2-baseline HEAD
```

This is the reference for the release plan's boundary checks. Creating it now removes the
guesswork that plan currently asks for.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/package.json
git commit -m "chore(mobile): discover v2 contract tests by glob"
```

---

## Task R1: Name resolution

Rows carry `siteId`, `zoneId`, `cameraId` — **not names** — and cameras carry no name at all. The
spec forbids rendering an identifier as a label, so v2 must resolve names and **omit** what it cannot
resolve. v1 falls back to raw ids; do not copy that.

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/records.ts` (moved here from the home plan — every plan needs it)
- Create: `apps/mobile/src/redesign-v2/state/nameResolution.ts`
- Test: `apps/mobile/src/redesign-v2/state/nameResolution.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

export function buildNameMaps(input: {
  cameras: unknown[];
  sites: unknown[];
  zones: unknown[];
}): NameMaps;

export function resolveCameraName(maps: NameMaps, cameraId: string | null): string | null;

export function resolveLocation(maps: NameMaps, row: unknown): string;

// records.ts - created by Step 0, imported by every plan
export function readString(record: unknown, ...keys: string[]): string | null;
export function readNumber(record: unknown, ...keys: string[]): number | null;
export function readBoolean(record: unknown, ...keys: string[]): boolean | null;
export function readRows(record: unknown, ...keys: string[]): unknown[];
export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null;
```

- [ ] **Step 0: Write `records.ts` — the module every payload read depends on**

  This is not a move. The home plan no longer contains it, so the body lives here. Canonical payloads
  are open records, so every read is defensive and every absent value is `null`. Returning `0` or
  `''` here would turn "we do not know" into "it is none", which the whole design forbids.

```js
// apps/mobile/src/redesign-v2/state/records.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const r = loadServiceModule('../redesign-v2/state/records.ts');

test('a missing value is null, never a substituted default', () => {
  assert.equal(r.readString({}, 'name'), null);
  assert.equal(r.readNumber({}, 'total'), null);
  assert.equal(r.readBoolean({}, 'online'), null);
  assert.equal(r.readRecord({}, 'nested'), null);
});

test('a non-record input never throws and yields nothing', () => {
  assert.equal(r.readString(null, 'name'), null);
  assert.equal(r.readString('text', 'name'), null);
  assert.deepEqual(r.readRows(undefined, 'rows'), []);
});

test('the first key carrying a usable value wins', () => {
  assert.equal(r.readString({ label: 'Warehouse' }, 'name', 'label'), 'Warehouse');
  assert.equal(r.readString({ name: '  ', label: 'Warehouse' }, 'name', 'label'), 'Warehouse');
});

test('strings are trimmed and blank counts as absent', () => {
  assert.equal(r.readString({ name: '  Main Gate  ' }, 'name'), 'Main Gate');
  assert.equal(r.readString({ name: '   ' }, 'name'), null);
});

test('zero and false are real values and are preserved', () => {
  assert.equal(r.readNumber({ total: 0 }, 'total'), 0);
  assert.equal(r.readBoolean({ online: false }, 'online'), false);
});

test('a non-finite or non-numeric value is unknown, not zero', () => {
  assert.equal(r.readNumber({ total: Number.NaN }, 'total'), null);
  assert.equal(r.readNumber({ total: Number.POSITIVE_INFINITY }, 'total'), null);
  assert.equal(r.readNumber({ total: '12' }, 'total'), null);
});

test('only real booleans count', () => {
  assert.equal(r.readBoolean({ online: 'true' }, 'online'), null);
});

test('rows are always an array and non-arrays are empty', () => {
  assert.deepEqual(r.readRows({ items: [1, 2] }, 'rows', 'items'), [1, 2]);
  assert.deepEqual(r.readRows({ rows: 'nope' }, 'rows'), []);
});
```

Run: `cd apps/mobile && node --test src/redesign-v2/state/records.contract.test.mjs`
Expected: FAIL — module does not exist. Then write:

```ts
// apps/mobile/src/redesign-v2/state/records.ts

// Canonical payloads are open records (`CanonicalRecord & { id: string }`), so a field
// being in the type does not mean it arrives. Every read is defensive and every absent
// value is null - returning 0 or '' would turn "unknown" into "none".
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readString(record: unknown, ...keys: string[]): string | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

export function readNumber(record: unknown, ...keys: string[]): number | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    // Number.isFinite rejects NaN and Infinity; a numeric string is not a number.
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

export function readBoolean(record: unknown, ...keys: string[]): boolean | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

export function readRows(record: unknown, ...keys: string[]): unknown[] {
  const source = asRecord(record);
  if (!source) return [];
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null {
  const source = asRecord(record);
  if (!source) return null;
  for (const key of keys) {
    const nested = asRecord(source[key]);
    if (nested) return nested;
  }
  return null;
}
```

Run the test again. Expected: PASS — eight tests.

**Note on the fixtures below.** They supply a camera `name` and a zone `name` so the resolution logic
is testable. **The repo's mock server sends neither** — `getCameras` returns
`{ id, siteId }` (`veyvizPorts.contract.test.mjs:174-186`) and `listZones` returns `{ id, siteId }`.
So these maps are empty against the mock, and will be empty in production too unless the backend
supplies names. Capture a real `getCameras` and `listZones` response from a live tenant and correct
the key lists before relying on them. If names genuinely never arrive, that is a backend blocker to
escalate, not a UI decision — see §2 of the ground truth on primary labels.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/state/nameResolution.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// Shapes taken from veyvizPorts.contract.test.mjs, not from what we wish they were.
const maps = m.buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'cam-01', siteId: 'site-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

test('names resolve from the list endpoints', () => {
  assert.equal(m.resolveCameraName(maps, 'cam-01'), 'Main Gate');
  assert.equal(m.resolveCameraName(maps, 'camera-1'), 'Main Gate');
});

test('an unresolvable camera yields null, never its identifier', () => {
  assert.equal(m.resolveCameraName(maps, 'cam-unknown'), null);
  assert.equal(m.resolveCameraName(maps, null), null);
});

test('a location chain is built from human names only', () => {
  assert.equal(
    m.resolveLocation(maps, { siteId: 'site-1', zoneId: 'zone-1' }),
    'HQ \u00B7 Entrance',
  );
});

test('an unresolvable level is omitted rather than shown as an id', () => {
  assert.equal(m.resolveLocation(maps, { siteId: 'site-1', zoneId: 'zone-nope' }), 'HQ');
  assert.equal(m.resolveLocation(maps, { siteId: 'site-nope', zoneId: 'zone-nope' }), '');
});

test('no identifier ever appears in a resolved location', () => {
  const location = m.resolveLocation(maps, {
    siteId: 'site-xyz',
    zoneId: 'zone-xyz',
    cameraId: 'cam-xyz',
  });
  for (const id of ['site-xyz', 'zone-xyz', 'cam-xyz']) {
    assert.equal(location.includes(id), false, id);
  }
});

test('an explicit name on the row is preferred over a lookup', () => {
  assert.equal(
    m.resolveLocation(maps, { siteName: 'Warehouse', zoneId: 'zone-1' }),
    'Warehouse \u00B7 Entrance',
  );
});

test('cameras without names contribute nothing rather than an id', () => {
  const bare = m.buildNameMaps({
    cameras: [{ id: 'camera-9', cameraId: 'cam-09', status: 'online' }],
    sites: [],
    zones: [],
  });
  assert.equal(m.resolveCameraName(bare, 'cam-09'), null);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/nameResolution.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/state/nameResolution.ts
import { readString } from './records';

export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

function indexByIds(rows: unknown[], idKeys: string[], nameKeys: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) {
    const name = readString(row, ...nameKeys);
    // A row with no name contributes nothing. Indexing an id to itself is how
    // identifiers leak into labels.
    if (!name) continue;
    for (const key of idKeys) {
      const id = readString(row, key);
      if (id) map.set(id, name);
    }
  }
  return map;
}

export function buildNameMaps(input: {
  cameras: unknown[];
  sites: unknown[];
  zones: unknown[];
}): NameMaps {
  return {
    camera: indexByIds(input.cameras, ['cameraId', 'id'], ['name', 'label', 'cameraName']),
    site: indexByIds(input.sites, ['id', 'siteId'], ['name', 'label', 'displayName']),
    zone: indexByIds(input.zones, ['id', 'zoneId'], ['name', 'label']),
  };
}

export function resolveCameraName(maps: NameMaps, cameraId: string | null): string | null {
  return cameraId ? (maps.camera.get(cameraId) ?? null) : null;
}

// Builds the human location chain. Every level that cannot be named is dropped;
// an identifier is never substituted.
export function resolveLocation(maps: NameMaps, row: unknown): string {
  const site =
    readString(row, 'siteName') ?? (maps.site.get(readString(row, 'siteId') ?? '') || null);
  const zone =
    readString(row, 'zoneName') ?? (maps.zone.get(readString(row, 'zoneId') ?? '') || null);
  return [site, zone].filter((part): part is string => Boolean(part)).join(' \u00B7 ');
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/nameResolution.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/state/
git commit -m "feat(mobile): resolve human names and never render an identifier"
```

---

## Task R2: Camera health

Replaces the `readBoolean(camera, 'online')` used by the home and live plans, which reads a field
that does not exist and consequently renders "All clear" on a site where every camera is offline.

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/cameraHealth.ts`
- Test: `apps/mobile/src/redesign-v2/state/cameraHealth.contract.test.mjs`

**Interfaces:**

- Produces: `type CameraHealth = 'online' | 'offline' | 'degraded'`
- Produces: `readCameraHealth(row: unknown): CameraHealth | null`

There is exactly one exported reader. `readCameraOnline` and `isCameraOnline` do not exist and must
not be introduced: a boolean cannot represent `degraded`, and every attempt to squeeze the three-state
server enum into one collapses `degraded` into "unknown", which is the precise fault this module
exists to surface. The home and live plans consume `readCameraHealth` directly.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/state/cameraHealth.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { readCameraHealth } = loadServiceModule('../redesign-v2/state/cameraHealth.ts');

test('the real payload shape is understood', () => {
  assert.equal(
    readCameraHealth({ id: 'camera-1', cameraId: 'cam-01', agentId: 'agent-1', status: 'online' }),
    'online',
  );
});

test('offline is recognised', () => {
  assert.equal(readCameraHealth({ status: 'offline' }), 'offline');
});

test('the status is matched case-insensitively', () => {
  assert.equal(readCameraHealth({ status: 'ONLINE' }), 'online');
});

test('degraded is a known fault, not an unknown state', () => {
  // contracts.ts:303 is z.enum(['online','offline','degraded']) and projection.ts:65-74
  // funnels everything unrecognised into 'degraded'. Treating it as unknown would hide
  // every genuinely degraded camera behind "Status unknown".
  assert.equal(readCameraHealth({ status: 'degraded' }), 'degraded');
  assert.equal(readCameraHealth({ status: 'provisioning' }), 'degraded');
});

test('a missing field is unknown, never a fault', () => {
  assert.equal(readCameraHealth({}), null);
  assert.equal(readCameraHealth(null), null);
});

test('a boolean online field is NOT how this API reports health', () => {
  // Guards the exact defect this module exists to fix.
  assert.equal(readCameraHealth({ online: true }), null);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/cameraHealth.contract.test.mjs`
  Expected: FAIL, module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/state/cameraHealth.ts
import { readString } from './records';

export type CameraHealth = 'online' | 'offline' | 'degraded';

// The mobile API reports camera health as a closed STRING enum, not a boolean:
// contracts.ts:303 is z.enum(['online','offline','degraded']).
// 'degraded' is a KNOWN fault. Only a missing or unreadable status is unknown.
export function readCameraHealth(row: unknown): CameraHealth | null {
  const raw = readString(row, 'status')?.toLowerCase();
  if (!raw) return null;
  if (raw === 'online' || raw === 'offline' || raw === 'degraded') return raw;
  // Matches the server's own normalisation at projection.ts:65-74: anything the
  // server did not recognise has already been mapped to 'degraded', so a value
  // arriving here that is none of the three is still a fault, not an unknown.
  return 'degraded';
}
```

Do not add `state`, `healthy` or `live` as alternative field names or values. The enum is closed;
they cannot arrive, and hedging for them is how the boolean version smuggled itself back in.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/cameraHealth.contract.test.mjs`
  Expected: PASS, six tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/state/
git commit -m "feat(mobile): read camera health from the status field the API returns"
```

---

## Task R3: Capability and permission resolution

Nothing in the original plans populated capabilities, `canAcknowledge` or `canTriage`. Five plans
consume them; zero produce them. v2 therefore boots with every tab reporting the feature is
unavailable.

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/accessResolution.ts`
- Test: `apps/mobile/src/redesign-v2/state/accessResolution.contract.test.mjs`

**Interfaces:**

- Consumes: `CanonicalAccess` = `{ principalType, principalIds, roles, permissions, scopedPermissions, accessRevision? }`
- Produces:

```ts
export type ResolvedAccess = {
  granted: CapabilityName[];
  canAcknowledge: boolean;
  canTriage: boolean;
};

export function resolveAccess(access: unknown): ResolvedAccess;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/state/accessResolution.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveAccess } = loadServiceModule('../redesign-v2/state/accessResolution.ts');

test('every capability is permission-gated; nothing is free', () => {
  const none = resolveAccess({ permissions: [], scopedPermissions: [], roles: [] });
  assert.deepEqual(none.granted, []);
});

test('permission-gated capabilities fail closed', () => {
  // The /me fixture in veyvizPorts.contract.test.mjs returns exactly this.
  const access = resolveAccess({
    principalType: 'user',
    principalIds: ['user-1'],
    roles: ['viewer'],
    permissions: [],
    scopedPermissions: [],
  });
  for (const gated of [
    'live',
    'recordings',
    'analytics',
    'lnpr',
    'watchlist',
    'notifications',
    'reports',
  ]) {
    assert.equal(access.granted.includes(gated), false, gated);
  }
  assert.equal(access.canAcknowledge, false);
  assert.equal(access.canTriage, false);
});

test('a missing or malformed access payload grants nothing gated', () => {
  for (const payload of [null, { permissions: 'nope' }]) {
    const granted = resolveAccess(payload).granted;
    assert.equal(granted.includes('live'), false);
    assert.equal(granted.includes('watchlist'), false);
  }
});

test('capabilities are granted by the real permission strings', () => {
  // mobile-experience.client.ts:39-53 - the actual catalogue, not invented names.
  const access = resolveAccess({
    permissions: ['camera.streams.read', 'recording.files.read', 'analytics.kpis.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('live'));
  assert.ok(access.granted.includes('recordings'));
  assert.ok(access.granted.includes('analytics'));
  assert.equal(access.granted.includes('lnpr'), false);
});

test('the live tab is gated by camera.streams.read, not camera.registry.read', () => {
  // mobile-live.controller.ts:91,112,133 guard /live/cameras, /live/sessions and
  // /live/preview-tickets with camera.streams.read. camera.registry.read opens only
  // GET /mobile/cameras (mobile-read.controller.ts:343). Granting Live on the registry
  // read hands the user a tab that 403s on every stream.
  const registryOnly = resolveAccess({
    permissions: ['camera.registry.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(registryOnly.granted.includes('live'), false);

  const streams = resolveAccess({
    permissions: ['camera.streams.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(streams.granted.includes('live'));
});

test('a wildcard permission grants every capability', () => {
  // mobile-experience.service.ts:1419 and :1436 both test permission === '*'.
  // An administrator holds it, and without this branch boots into an app with
  // every tab disabled.
  const admin = resolveAccess({ permissions: ['*'], scopedPermissions: [], roles: ['admin'] });
  for (const name of [
    'live',
    'recordings',
    'analytics',
    'lnpr',
    'watchlist',
    'notifications',
    'reports',
  ]) {
    assert.ok(admin.granted.includes(name), name);
  }
  assert.equal(admin.canAcknowledge, true);
  assert.equal(admin.canTriage, true);
});

test('watchlist needs both the watchlist grant and the alert read', () => {
  // No mobile route enforces watchlist.matches.read; the screen reads getAlerts,
  // which needs alerts.alerts.read. Either one alone yields a screen that cannot load.
  const grantOnly = resolveAccess({
    permissions: ['watchlist.matches.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(grantOnly.granted.includes('watchlist'), false);

  const both = resolveAccess({
    permissions: ['watchlist.matches.read', 'alerts.alerts.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(both.granted.includes('watchlist'));
});

test('notifications and reports are gated by alerts.alerts.read', () => {
  // mobile-read.controller.ts:148,170,192,214 - /mobile/notifications requires it.
  const access = resolveAccess({
    permissions: ['alerts.alerts.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('notifications'));
  assert.ok(access.granted.includes('reports'));
});

test('a scoped permission grants the same capability as an unscoped one', () => {
  // resolveScopedPermissionsInAnyScope (permissions-resolver.service.ts:261-301)
  // returns a plain subset of the catalogue with no scope prefix. The prefix
  // stripping below is defensive only.
  const access = resolveAccess({
    permissions: [],
    scopedPermissions: ['recording.files.read'],
    roles: [],
  });
  assert.ok(access.granted.includes('recordings'));
});

test('writing is separate from reading', () => {
  const viewer = resolveAccess({
    permissions: ['alerts.alerts.read', 'analytics.lnpr.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(viewer.canAcknowledge, false);
  assert.equal(viewer.canTriage, false);

  const operator = resolveAccess({
    permissions: ['alerts.alerts.write', 'lpr.visits.annotate'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(operator.canAcknowledge, true);
  assert.equal(operator.canTriage, true);
});

test('matching is case-insensitive', () => {
  const access = resolveAccess({
    permissions: ['CAMERA.STREAMS.READ', 'Alerts.Alerts.Write'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('live'));
  assert.equal(access.canAcknowledge, true);
});

test('an unrelated permission grants nothing by accident', () => {
  const access = resolveAccess({
    permissions: ['billing.invoices.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(access.granted.includes('live'), false);
  assert.equal(access.granted.includes('analytics'), false);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/accessResolution.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/state/accessResolution.ts
import { CAPABILITY_NAMES, type CapabilityName } from './capability';
import { readRows } from './records';

export type ResolvedAccess = {
  granted: CapabilityName[];
  canAcknowledge: boolean;
  canTriage: boolean;
};

// The real permission catalogue is thirteen literal strings, enumerated in
// services/api-gateway/src/api/mobile/mobile-experience.client.ts:39-53.
// Do NOT pattern-match on segments like 'live' or 'acknowledge' - none of those
// words appear in any real permission, so a matcher built on them grants nothing
// and the app boots with every tab reporting the feature unavailable.
// Every entry lists the permissions the tab's OWN endpoints enforce, and ALL of them
// are required. A permission that merely unmasks a field (lpr.plates.full_read) or
// opens a different endpoint (camera.registry.read, dashboard.snapshots.read) does not
// belong here: granting on it hands the user a tab that 403s on every call.
const CAPABILITY_PERMISSIONS: Record<CapabilityName, string[]> = {
  // /live/cameras, /live/sessions and /live/preview-tickets are guarded by
  // camera.streams.read (mobile-live.controller.ts:91,112,133), NOT by
  // camera.registry.read, which only opens GET /mobile/cameras
  // (mobile-read.controller.ts:343). They are separate canonical permissions
  // (permission-aliases.ts:23).
  live: ['camera.streams.read'],
  recordings: ['recording.files.read'],
  // mobile-read.controller.ts:321
  analytics: ['analytics.kpis.read'],
  // mobile-read.controller.ts:573+. lpr.plates.full_read only unmasks the plate.
  lnpr: ['analytics.lnpr.read'],
  // The watchlist feed is getAlerts filtered by typeKey, so it needs the alert read
  // as well as the watchlist grant. No mobile route enforces watchlist.matches.read.
  watchlist: ['watchlist.matches.read', 'alerts.alerts.read'],
  // mobile-read.controller.ts:148,170,192,214
  notifications: ['alerts.alerts.read'],
  // There is no reports port in VeyvizApiPorts; report-delivery is a notification
  // resourceType (veyvizPorts.ts:240,251), so the notification read is the real gate.
  reports: ['alerts.alerts.read'],
};

// mobile-experience.service.ts:1419 and :1436 both test for this explicitly.
// An administrator holds it in place of the enumerated strings.
const WILDCARD = '*';

const ACKNOWLEDGE_PERMISSION = 'alerts.alerts.write';
const TRIAGE_PERMISSION = 'lpr.visits.annotate';

function held(access: unknown): Set<string> {
  return new Set(
    [...readRows(access, 'permissions'), ...readRows(access, 'scopedPermissions')]
      .map((value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''))
      // Defensive: if a scoped permission ever arrives as 'site-1:alerts.alerts.read',
      // the capability is the same either way, so the scope prefix is dropped.
      .map((value) => (value.includes(':') ? value.slice(value.lastIndexOf(':') + 1) : value))
      .filter(Boolean),
  );
}

function has(permissions: Set<string>, permission: string): boolean {
  return permissions.has(WILDCARD) || permissions.has(permission);
}

export function resolveAccess(access: unknown): ResolvedAccess {
  const permissions = held(access);
  return {
    granted: CAPABILITY_NAMES.filter((name) =>
      CAPABILITY_PERMISSIONS[name].every((permission) => has(permissions, permission)),
    ),
    canAcknowledge: has(permissions, ACKNOWLEDGE_PERMISSION),
    canTriage: has(permissions, TRIAGE_PERMISSION),
  };
}
```

These are the thirteen real permissions, read from
`services/api-gateway/src/api/mobile/mobile-experience.client.ts:39-53`:

`topology.sites.read` · `dashboard.snapshots.read` · `analytics.kpis.read` ·
`camera.registry.read` · `alerts.alerts.read` · `alerts.alerts.write` · `recording.files.read` ·
`recording.signed_urls.export` · `analytics.lnpr.read` · `analytics.lnpr.full_plate.read` ·
`lpr.plates.full_read` · `lpr.visits.annotate` · `watchlist.matches.read`

An earlier version of this task matched on segments — `'live'`, `'acknowledge'`, `'triage'` — none
of which appear in any real permission, so every capability resolved false and the app booted with
every tab reporting the feature unavailable. That is the same user-visible outcome as the defect
this task exists to fix. **Build the test fixtures from the thirteen strings above**, not from
invented ones; the repo's `/me` fixture returns an empty array and cannot tell you the vocabulary.

**`camera.streams.read` is deliberately not in that list of thirteen.** That list is
`MOBILE_PERMISSIONS`, the filter applied to `scopedPermissions`. The permission the Live endpoints
actually enforce is a canonical permission outside it, so the Live capability must be resolved from
the full `permissions` set (`mobile-experience.client.ts:111-156`, `mobile-experience.service.ts:83`)
and will never appear in `scopedPermissions`. `resolveAccess` reads both, which is why this works;
do not "fix" it by restricting the reader to `scopedPermissions`.

**The `reports` capability** opens a screen backed by report-delivery notifications, not by a
reports port — there is none in `VeyvizApiPorts`. `alerts.alerts.read` is therefore the correct
gate, and the screen must say plainly that reports are delivered rather than generated on mobile.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/accessResolution.contract.test.mjs`
  Expected: PASS, twelve tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/state/
git commit -m "feat(mobile): resolve v2 capabilities and permissions from the access payload"
```

---

## Task R4: A biometric gate that actually gates

`createExpoSecureSessionStorage()` discards its options argument and hard-codes
`requireAuthentication: false` (`mobileSessionRuntime.ts:383-390`). The original biometric store
therefore protected nothing while the UI claimed the keystore was guarding it, and its contract test
could not detect that because it asserted against a fake.

Verified Android behaviour (Expo SDK 54 docs):

- `requireAuthentication` maps to `setUserAuthenticationRequired(true)`, API 23+.
- `SecureStore.canUseBiometricAuthentication()` reports whether a _sufficiently secure_ method is enrolled.
- **Every operation prompts on Android, including writes.**
- On enrolment change the key is invalidated and `getItemAsync` **resolves to `null`** — it does not throw.
- Emulators do not enforce the gate. Only a real device proves this works.
- Auto Backup is already disabled by `plugins/withAndroidSecurity.js`, so restore-corruption is handled.

**Files:**

- Create: `apps/mobile/src/redesign-v2/auth/protectedStorage.ts`
- Modify: `apps/mobile/src/redesign-v2/auth/biometricStore.ts` (from foundation Task 13)
- Test: `apps/mobile/src/redesign-v2/auth/protectedStorage.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type ProtectedStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  canUseBiometrics(): Promise<boolean>;
};

export function createProtectedStorage(secureStore?: unknown): ProtectedStorage;
export const PROTECTED_OPTIONS: { requireAuthentication: true; keychainService: string };
export function protectedOptions(secureStore: SecureStoreModule): typeof PROTECTED_OPTIONS & {
  keychainAccessible?: unknown;
};
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/auth/protectedStorage.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { createProtectedStorage, PROTECTED_OPTIONS } = loadServiceModule(
  '../redesign-v2/auth/protectedStorage.ts',
);

function spy() {
  const calls = [];
  return {
    calls,
    module: {
      getItemAsync: async (key, options) => {
        calls.push(['get', key, options]);
        return null;
      },
      setItemAsync: async (key, value, options) => {
        calls.push(['set', key, options]);
      },
      deleteItemAsync: async (key, options) => {
        calls.push(['delete', key, options]);
      },
      canUseBiometricAuthentication: () => true,
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
    },
  };
}

test('every operation forwards requireAuthentication to expo-secure-store', async () => {
  const { calls, module } = spy();
  const storage = createProtectedStorage(module);
  await storage.setItemAsync('k', 'v');
  await storage.getItemAsync('k');
  await storage.deleteItemAsync('k');
  assert.equal(calls.length, 3);
  for (const [kind, , options] of calls) {
    assert.equal(options?.requireAuthentication, true, kind);
  }
});

test('every operation also pins the key to this device, so a backup cannot carry it', async () => {
  // mobileSessionRuntime.ts:388 sets AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY on the
  // unprotected store for exactly this reason. Omitting it here would be a silent
  // weakening of the store that is supposed to be the stronger of the two.
  const { calls, module } = spy();
  const storage = createProtectedStorage(module);
  await storage.setItemAsync('k', 'v');
  await storage.getItemAsync('k');
  await storage.deleteItemAsync('k');
  for (const [kind, , options] of calls) {
    assert.equal(options?.keychainAccessible, module.WHEN_UNLOCKED_THIS_DEVICE_ONLY, kind);
  }
});

test('the option object is the protected one, not a bare literal', () => {
  assert.equal(PROTECTED_OPTIONS.requireAuthentication, true);
  assert.equal(typeof PROTECTED_OPTIONS.keychainService, 'string');
});

test('biometric availability is reported by SecureStore, which knows if the method is strong enough', async () => {
  const { module } = spy();
  assert.equal(await createProtectedStorage(module).canUseBiometrics(), true);

  const weak = { ...module, canUseBiometricAuthentication: () => false };
  assert.equal(await createProtectedStorage(weak).canUseBiometrics(), false);
});

test('a SecureStore without the capability probe reports no biometrics rather than assuming', async () => {
  const { module } = spy();
  const older = { ...module };
  delete older.canUseBiometricAuthentication;
  assert.equal(await createProtectedStorage(older).canUseBiometrics(), false);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/protectedStorage.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/auth/protectedStorage.ts

// createExpoSecureSessionStorage() in src/services/ hard-codes
// requireAuthentication:false and ignores any options passed to it
// (mobileSessionRuntime.ts:383-390). v2 therefore owns this adapter, so the
// keystore gate the UI promises is the gate the data actually has.

export const PROTECTED_OPTIONS = {
  requireAuthentication: true as const,
  keychainService: 'veyviz.mobile.v2.biometric',
};

// The existing unprotected store sets keychainAccessible to
// AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY (mobileSessionRuntime.ts:388) specifically so a
// session cannot migrate to another device through a backup. Dropping it here would
// silently weaken the store that is meant to be the stronger of the two. The protected
// copy is only ever read behind an interactive prompt, so WHEN_UNLOCKED is the correct,
// stricter choice. The constant is read off the injected module because the
// contract-test sandbox cannot import expo-secure-store.
export function protectedOptions(secureStore: SecureStoreModule) {
  const accessible = secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
  return accessible === undefined
    ? PROTECTED_OPTIONS
    : { ...PROTECTED_OPTIONS, keychainAccessible: accessible };
}

export type ProtectedStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  canUseBiometrics(): Promise<boolean>;
};

type SecureStoreModule = {
  getItemAsync(key: string, options?: unknown): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: unknown): Promise<void>;
  deleteItemAsync(key: string, options?: unknown): Promise<void>;
  canUseBiometricAuthentication?: () => boolean;
  WHEN_UNLOCKED_THIS_DEVICE_ONLY?: unknown;
};

declare const require: (specifier: string) => SecureStoreModule;

export function createProtectedStorage(injected?: unknown): ProtectedStorage {
  const secureStore = (injected as SecureStoreModule | undefined) ?? require('expo-secure-store');
  const options = protectedOptions(secureStore);

  return {
    getItemAsync: (key) => secureStore.getItemAsync(key, options),
    setItemAsync: (key, value) => secureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key) => secureStore.deleteItemAsync(key, options),
    // Reports whether an enrolled method is strong enough for keystore protection.
    // An older SecureStore without the probe reports false rather than assuming.
    canUseBiometrics: async () =>
      typeof secureStore.canUseBiometricAuthentication === 'function'
        ? secureStore.canUseBiometricAuthentication()
        : false,
  };
}
```

- [ ] **Step 4: Correct `BiometricSessionStore` for the real invalidation behaviour**

  Three corrections to foundation Task 13:
  1. Construct it with `createProtectedStorage()`, **not** `createExpoSecureSessionStorage()`.
  2. Drop the `PROTECTED` argument from its own calls — the adapter now owns the options.
  3. **An invalidated key resolves to `null`, it does not throw.** The original `read()` inferred
     enrolment-change from a thrown error, so that branch could never fire. Distinguish the two
     cases by the enabled flag:

```ts
  async read(): Promise<BiometricReadResult> {
    const enabled = await this.isEnabled();
    let raw: string | null;
    try {
      raw = await this.secureStorage.getItemAsync(BIOMETRIC_SESSION_KEY);
    } catch {
      return { status: 'unreadable' };
    }
    // Enabled but absent means the keystore invalidated the key - enrolment changed,
    // or the user cancelled the prompt. Either way the stored authority is untrustworthy.
    if (!raw) return enabled ? { status: 'unreadable' } : { status: 'absent' };
    try {
      const parsed: unknown = JSON.parse(raw);
      return isResumable(parsed) ? { status: 'ok', session: parsed } : { status: 'unreadable' };
    } catch {
      return { status: 'unreadable' };
    }
  }
```

Update Task 13's tests accordingly: the "unreadable" case must be driven by `null` with the flag
set, not only by a throw.

- [ ] **Step 5: Make the gate guard the session the app actually resumes**

  This is the defect that survived the last review. `createProtectedStorage` forwards
  `requireAuthentication: true` correctly — but nothing reads the key it protects, so the gate guards
  a copy no code consumes.

  As foundation Task 16 stands: `bootstrapForLaunch()` loads the full session — access token and
  refresh token — from `veyviz.mobile.session.v1`, written by `createExpoSecureSessionStorage()` with
  `requireAuthentication: false` (`mobileSessionRuntime.ts:203`, `:383-390`). `unlock()` calls
  `LocalAuthentication.authenticateAsync` and then sets the destination to `Tabs`. **It never calls
  `biometric.read()`.** Two copies of the refresh token exist and the reachable one is unprotected,
  while the UI promises keystore protection.

  Three changes:
  1. **Launch does not prompt.** Call only `isEnabled()` and `canUseBiometrics()` during
     `bootstrapForLaunch` — neither touches the protected key, so no keystore prompt fires during
     Splash. `resolveLaunchDestination` takes `biometricEnabled` and `biometricUsable`; drop
     `biometricReadable`.

  2. **Unlock reads the protected key, and only that key admits you.** The biometric prompt must gate
     real data, not just a navigation decision:

```ts
const unlock = useCallback(async () => {
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock Veyviz',
    disableDeviceFallback: false,
  });
  const next = nextUnlockState(toOutcome(result));
  setUnlockState(next);
  if (next.phase !== 'unlocked') {
    if (next.phase === 'reauthenticate-required') {
      await runtime.biometric.disable();
      await runtime.session.clearLocalState();
    }
    return;
  }

  // The gesture succeeded; now read what it was protecting. Entering on the
  // gesture alone would leave the keystore guarding a copy nobody consumes.
  const stored = await runtime.biometric.read();
  if (stored.status !== 'ok') {
    // Enrolment changed, or the key is otherwise unreadable. The stored authority
    // is untrustworthy, so fall back to a full sign-in rather than resuming.
    await runtime.biometric.disable();
    await runtime.session.clearLocalState();
    setUnlockState({ phase: 'reauthenticate-required', reason: 'enrollment-changed' });
    return;
  }

  await runtime.session.saveSession(stored.session);
  setSession(stored.session);
  setDestination({ route: 'Tabs' });
}, [runtime]);
```

3. **Do not leave a resumable duplicate.** While biometric unlock is enabled, the unprotected
   `veyviz.mobile.session.v1` entry must not hold a resumable session — otherwise the gate is
   bypassable by anything that can read SecureStore without authentication. On `enable()`, write the
   protected copy and then call `sessions.clearLocalState()`; on unlock, restore it from the
   protected read as above. State this explicitly in `BiometricSessionStore.enable`.

**Prove the wiring, not the adapter.** Foundation Task 13's assertion
`write[2].requireAuthentication === true` breaks once the store stops passing options itself
(Step 4), and R4's replacement asserts against a hand-written spy — the fake-based proof the ground
truth names as the archetype defect. Replace both with a test that constructs
`BiometricSessionStore` the way production does and asserts the options object reaching the
`expo-secure-store` module boundary carries both `requireAuthentication: true` and the
`keychainAccessible` value returned by `protectedOptions()`, so a bare literal cannot satisfy it. Add one asserting `unlock()` does not reach `Tabs` when `read()` returns
`unreadable`. Without these, the wiring can regress to the unprotected factory with every test green
— which is exactly how this defect survived two reviews.

- [ ] **Step 6: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/protectedStorage.contract.test.mjs src/redesign-v2/auth/biometricStore.contract.test.mjs`
  Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/auth/
git commit -m "feat(mobile): gate the v2 resume session on the device keystore for real"
```

---

## Task R5: A reachable resource layer

`partial`, `stale` and `offline` were unreachable: `useResource` never accepted `truncation` or
`isStale`, no caller passed `isOffline`, and every list fetched page 1 against a server cap of 50
while presenting itself as complete.

**Files:**

- Modify: `apps/mobile/src/redesign-v2/state/useResource.ts`
- Create: `apps/mobile/src/redesign-v2/state/useConnectivity.ts`
- Modify: `apps/mobile/package.json` (add `@react-native-community/netinfo` via `npx expo install`)
- Test: `apps/mobile/tests/render/v2/use-resource.render.test.tsx`

**Interfaces:**

- Produces:

```ts
export const PAGE_LIMIT = 50; // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts
export const NOTIFICATION_LIMIT = 25; // matches boundedInteger(limit, 25, 1, 50)

export type LoaderResult<T> =
  | { ok: true; data: T; truncation?: { shown: number; capped: boolean }; stale?: boolean }
  | { ok: false; error: MobileApiError };

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options?: { isEmpty?: (data: T) => boolean },
): ResourceState<T> & { reload: () => void; refreshing: boolean };
// No `deps` option. Step 1 removes it: every call site already wraps `loader`
// in useCallback with the correct dependencies, and a caller-supplied array
// gave the effect variable arity, which React rejects.

export function useConnectivity(): boolean; // true when offline
```

- [ ] **Step 1: Correct the hook**

  Four changes:
  1. **Accept truncation and staleness from the loader.** Pass both into `resolveResourceState`, so a
     capped list says so.
  2. **Read connectivity from `useConnectivity()`** inside the hook and pass it as `isOffline`. No
     caller should have to remember.
  3. **Fix the dependency array.** `[attempt, ...deps]` has variable arity, which React rejects if a
     caller ever varies it, and `loader` is omitted, so a session refresh leaves every hook calling
     with a stale token. Use `[loader, attempt]` and drop the `deps` option — every call site already
     wraps `loader` in `useCallback` with the correct dependencies.
  4. **Keep previous data while refetching.** Do not `setResult(null)` on every dep change; that
     replaces the whole list with a skeleton on every keystroke and every filter change. Hold the
     last successful data and expose a `refreshing` flag instead.

- [ ] **Step 2: Make every list loader report truncation**

  In each of `useHomeModel`, `useAlerts`, `useLiveCameras`, `useVehicleVisits`, `useRecordings` and
  `useNotifications`, return:

```ts
return {
  ok: true as const,
  data: rows,
  truncation: { shown: rows.length, capped: rows.length >= PAGE_LIMIT },
};
```

using `NOTIFICATION_LIMIT` for notifications. This makes `ResourceBoundary`'s existing
"Showing N · more not loaded" line reachable — the spec's capped-list rule currently has no
implementation.

- [ ] **Step 3: Debounce search**

  `AlertsListScreen`, `RecordingsScreen` and `VehicleActivityScreen` feed the search box straight into
  loader dependencies, so typing "warehouse" fires eighteen requests, and vehicle search additionally
  throws over 32 characters (`requirePlateSearch`). Debounce by 300 ms before the value reaches the
  loader, and cap the input at 32 characters.

- [ ] **Step 4: Split 401 from 403 in `statusForError`**

  A 401 is an authentication failure, not a permission refusal. Add a `reauthenticate` status that
  `RedesignV2App` observes to return to the auth stack. Rendering "Your account cannot view this"
  with no retry strands a user permanently after an administrator revokes access.

- [ ] **Step 5: Write the render test**

  Assert, through the real hook rather than a hand-built state object: a capped result yields
  `partial` and surfaces the truncation line; going offline yields `offline` and not `error`; and
  previous data stays on screen while a dependency change refetches.

- [ ] **Step 6: Run tests and commit**

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/tests/render/v2/ apps/mobile/package.json
git commit -m "feat(mobile): make the offline, stale and partial states reachable"
```

---

## Task R6: The services seam and the tab registry

The five feature plans require sixteen values threaded "from `RedesignV2App`" — a component none of
them modifies — and all five rewrite `AppTabs.tsx`. This is the collision that makes parallel
execution impossible.

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/ServicesContext.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Modify: `apps/mobile/src/redesign-v2/RedesignV2App.tsx`
- Test: `apps/mobile/tests/render/v2/services.render.test.tsx`

**Interfaces:**

- Produces:

```ts
export type Services = {
  api: VeyvizApiPorts;
  session: AuthSession; // non-null; the provider only mounts when authenticated
  sessions: NativeMobileSessionRuntime;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  playbackRuntime: ExpoRecordingPlaybackRuntime;
  livePool: NativeLiveGridPlaybackPool;
  triageRuntime: NativeMobileLnprTriageRuntime;
  acknowledgement: NativeMobileAlertAcknowledgementRuntime;
  biometric: BiometricSessionStore;
  access: ResolvedAccess; // granted capabilities + canAcknowledge + canTriage
  names: NameMaps;
  sites: Array<{ id: string; name: string }>;
  workspaces: Array<{ tenantId: string; displayLabel: string }>;
  activeWorkspaceId: string | null;
  accountLabel: string; // the email captured at sign-in - never principalId
  onOpenAccount: () => void;
  onSelectWorkspace: (workspace: { tenantId: string; displayLabel: string }) => void;
  onRequestReauth: () => Promise<boolean>;
  onSignOut: () => void;
};

export function ServicesProvider({ value, children }): JSX.Element;
export function useServices(): Services;
```

- [ ] **Step 1: Build the provider**

  `RedesignV2App` constructs every runtime once, fetches `api.me(session)`, `listSites`,
  `getCameras` and `listZones` after authentication, derives `access` via `resolveAccess` and `names`
  via `buildNameMaps`, and supplies the whole object. `CapabilityProvider` takes
  `granted={services.access.granted}` — closing the defect where it was hard-coded empty.

  `accountLabel` is the email captured during sign-in. **Never render `session.principalId` or
  `session.sessionId`** — the original plans did both, violating a rule the spec states twice.

- [ ] **Step 2: Give each tab an entry file its plan alone owns**

  A registry alone does not remove the collision. If the screen map lives in `RedesignV2App.tsx`,
  five agents converge on _that_ file instead of on `AppTabs.tsx` — the same defect wearing a
  different name. Each feature plan needs a file **it alone writes**.

  Create `navigation/tabs/TabPlaceholder.tsx` plus five entry files, all as placeholders:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/AlertsTab.tsx
import React from 'react';

import { TabPlaceholder } from './TabPlaceholder';

// The Alerts plan replaces this body with its navigator. No other plan edits this file.
export default function AlertsTab() {
  return <TabPlaceholder name="Alerts" />;
}
```

and identically for `HomeTab.tsx`, `LiveTab.tsx`, `InsightsTab.tsx`, `MoreTab.tsx`.

`TabPlaceholder` must say plainly that the section is not built yet. It must never imitate an empty
data state, or an unbuilt tab is indistinguishable from a tenant that genuinely has no data.

`AppTabs.tsx` imports all five statically and is then **never edited again**:

```tsx
// apps/mobile/src/redesign-v2/navigation/AppTabs.tsx
import AlertsTab from './tabs/AlertsTab';
import HomeTab from './tabs/HomeTab';
import InsightsTab from './tabs/InsightsTab';
import LiveTab from './tabs/LiveTab';
import MoreTab from './tabs/MoreTab';

const Tab = createBottomTabNavigator<TabParamList>();

const TAB_SCREENS: Record<keyof TabParamList, React.ComponentType> = {
  Home: HomeTab,
  Live: LiveTab,
  Alerts: AlertsTab,
  Insights: InsightsTab,
  More: MoreTab,
};

export function AppTabs() {
  const theme = useTheme();
  return (
    <Tab.Navigator screenOptions={/* as before */}>
      {TAB_ORDER.map((name) => (
        <Tab.Screen component={TAB_SCREENS[name]} key={name} name={name} />
      ))}
    </Tab.Navigator>
  );
}
```

A feature plan's final task replaces the body of its own `<Tab>Tab.tsx` — one file, one writer.
`AppTabs.tsx` and `RedesignV2App.tsx` are written once, here, and are off-limits to Batch 2
thereafter. This is what actually makes the five plans parallel-safe.

- [ ] **Step 2c: Mount the account switcher once, at the root**

  `Services` exposes `onOpenAccount`, so `RedesignV2App` owns the sheet it opens. Mount
  `AccountSwitcherSheet` there — beside `AppTabs`, not inside any tab — holding its `visible` state
  and supplying `workspaces`, `activeWorkspaceId`, `onSelect` and `onSignOut` from the same values it
  already provides through the context.

  Mounting it inside a tab navigator instead would mean five independent sheets, only one of which
  the top-bar button could ever open. `onOpenAccount` simply sets `visible` to true.

- [ ] **Step 3: Remove props from every navigator**

  Each feature navigator calls `useServices()` and takes at most `{}`. Strike the "thread these props
  from `RedesignV2App`" step from all five feature plans; strike the `sites={[]}` hard-coding, since
  `AppShell` now reads `sites` from context.

- [ ] **Step 4: Write the test**

  Mount `RedesignV2App` itself with a stubbed `api` returning a fully-entitled `me` payload, and
  assert the Live tab renders cameras rather than "Live view is not available here". **Every existing
  render test injects its own capability list, so none of them tests the app the user installs.** This
  test is the one that would have caught it.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/
git commit -m "feat(mobile): add the v2 services seam and a collision-free tab registry"
```

---

## Task R7: Chrome — title, back, and cross-tab navigation

**Files:**

- Modify: `apps/mobile/src/redesign-v2/navigation/routes.ts`, `linking.ts`
- Test: `apps/mobile/tests/render/v2/shell.render.test.tsx`

**Ordering note.** `TopBar.tsx` and `AppShell.tsx` do not exist yet — the shell/home plan creates
them, and Batch 2 runs after R8. So Step 1 is not a modification here; it is the **required end
state** that the shell/home plan must produce when it creates those files. Steps 2–4 act on
`routes.ts` and `linking.ts`, which the foundation plan already created, and do apply now.

- [ ] **Step 1: Render the title and a back control**

  `AppShell` declares `title: string` and never destructures it, so roughly fifteen screens pass a
  title that is discarded and no pushed screen has a visible way back. Render the title in `TopBar`
  at `fontSize.section`, and add `onBack?: () => void` that renders a 44×44 labelled back
  `IconButton` when supplied. Every pushed screen passes it.

- [ ] **Step 2: Fix cross-tab navigation**

  `navigate('Live' as never)`, `'AlertDetail' as never`, `'Recordings' as never` and
  `'Insights' as never` target routes that do not exist in the calling stack. The `as never` casts
  silence the error that was correct. These are the highest-intent actions in the product — an alert
  at 2am leads to "Open live view".

  Type the root param list properly, delete every `as never`, and route through
  `navigation.getParent()` / `CommonActions.navigate({ name: 'Tabs', params: { screen, params } })`
  carrying the target id. "Open live view" from an alert must open **that camera**, not the Live tab.

- [ ] **Step 3: Fix the notification route table**

  `linking.ts` maps `recording → RecordingDetail`; the registered route is `RecordingPlayer`. Derive
  the table from the registered names, and add a contract test asserting every route in
  `NOTIFICATION_ROUTES` is registered. Add `https://app.veyviz.com` to `prefixes` to match the App
  Link intent filter already declared in `app.json`.

- [ ] **Step 4: Commit**

```bash
git add apps/mobile/src/redesign-v2/
git commit -m "feat(mobile): give v2 screens a title, a way back, and working cross-tab actions"
```

---

## Task R8: Dependency and tooling corrections

- [ ] **Step 1: Install native modules the Expo way**

  Replace `pnpm --filter @veyviz/mobile add …` with `npx expo install` for every SDK-coupled native
  package (`react-native-screens`, `react-native-gesture-handler`, `expo-local-authentication`,
  `@react-native-community/netinfo`). `pnpm add` installs `latest` and ignores SDK-54 compatibility,
  producing a native build failure that surfaces sixteen tasks later.

- [ ] **Step 2: Drop `@gorhom/bottom-sheet`**

  It is never imported by any of the seven plans — every sheet is a plain React Native `Modal`. It
  requires `react-native-reanimated`, which is absent from `package.json` and from
  `babel.config.js`, and current majors expect the New Architecture while `app.json` sets
  `newArchEnabled: false`. Remove it from the dependency list and from spec §4.

- [ ] **Step 3: Wire gesture-handler properly, or drop it too**

  If `react-native-screens`/`native-stack` gestures are wanted, add `import 'react-native-gesture-handler'`
  as the **first line** of `index.js`, wrap the root in `GestureHandlerRootView`, and add
  `react-native-gesture-handler/jestSetup` to `jest.setup.ts`. Otherwise remove it.

- [ ] **Step 4: Fix the token guard**

  Two defects make it useless: the `#123` test case cannot pass (the regex matches it and the length
  filter admits it), and the entrypoint guard `import.meta.url === \`file://${process.argv[1]}\``
  never matches on Windows, so the CLI silently no-ops on the stated dev platform.

  Use `pathToFileURL(process.argv[1]).href` for the guard, require a colour context before the `#`,
  and extend detection to `rgba()`/`hsl()` — `tokens.ts` itself uses `rgba(0,0,0,0.55)`, proving
  non-hex literals are idiomatic and currently invisible to the guard.

- [ ] **Step 5: Widen the allowed-modification list**

  `jest.config.cjs`'s `transformIgnorePatterns` does not whitelist `@react-navigation`, and five
  planned render suites mount `NavigationContainer`. The release plan currently forbids touching that
  file, leaving an agent stuck between a failing test and a stated boundary. Add
  `jest.config.cjs`, `jest.setup.ts`, `index.js` and `babel.config.js` to the allowed list in both
  the spec and the release plan.

- [ ] **Step 6: Validate the navigation stack under jest before Batch 2**

  Write one trivial test that mounts `NavigationContainer` + `createNativeStackNavigator` and
  renders a `<Text>`. If it fails, fix the transform now — not after five plans depend on it.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/package.json apps/mobile/jest.config.cjs apps/mobile/tools/ apps/mobile/index.js
git commit -m "chore(mobile): correct v2 dependency installation and tooling"
```

---

## Definition of done for this revision

- `pnpm --filter @veyviz/mobile run test:all` passes, discovering ≥ 31 contract test files by glob.
- A test mounts `RedesignV2App` itself and proves a fully-entitled tenant sees a usable Live tab.
- A test proves a capped list reports `partial`, and that offline reports `offline`, through the real
  `useResource`.
- `protectedStorage` forwards `requireAuthentication: true`, proven against a spy on the module
  boundary rather than a hand-written fake.
- No file outside `redesign-v2/` is modified except `App.tsx`, `package.json`, `src/env.d.ts`,
  `tools/`, `jest.config.cjs`, `jest.setup.ts`, `index.js` and `babel.config.js`.
- No feature plan needs to touch `AppTabs.tsx`, `RedesignV2App.tsx` or `package.json`.

## What Batch 2 must adopt

Each feature plan is revised in Phase 3 to: read the ground-truth document; use `readCameraHealth`,
`resolveLocation` and `resolveCameraName` instead of invented fields; call `useServices()` instead of
taking props; report truncation; drop `sites={[]}`; pass `onBack`; and build every test fixture from
`veyvizPorts.contract.test.mjs` rather than from what the projection expects.

`readCameraHealth` is the only camera-health reader, and it returns the three-state server enum
(R2). `readCameraOnline` and `isCameraOnline` were earlier names for a boolean version that could not
represent `degraded`; neither exists. A degraded camera is a known fault, never "unknown".
