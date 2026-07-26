# Veyviz Mobile v2 — Live Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 Live tab — grid, fullscreen live, and camera detail — so a camera streams only
while it is genuinely being watched, tiles paint immediately, and no server transcode is paid for a
camera nobody is looking at.

**Architecture:** Grid tiles render the existing MJPEG-over-WebSocket substream preview, gated on
tile visibility, screen focus and app foreground. A real WHEP/WebRTC session opens only in fullscreen
and only for one camera at a time. This is the dual-stream pattern the CCTV industry uses: substream
for multi-view, main session for single view.

**Tech Stack:** React Native 0.81.5, Expo 54, `react-native-webrtc` 124.0.7, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** the foundation plan and the shell/home plan. Do not start until both are complete.

## Streaming policy — the decisions this plan implements

| Requirement | How it is met |
| --- | --- |
| Stream only while actively viewed | Grid tiles bind `active` to visible ∧ focused ∧ foregrounded. Fullscreen opens exactly one WHEP peer and tears it down on unmount. |
| Immediate playback | A tile shows a JPEG frame within one WebSocket round trip. Fullscreen shows the tile's last JPEG frame as a poster immediately and swaps to WebRTC on first frame. |
| No HD | The gateway accepts `quality: 'auto' | 'sd'` only; HD cannot be requested. Never send `'hd'`. |
| H.265 handling | Measured, not assumed — Task 1, using the same offer-inspection probe the web app uses. |

**Cost consequence:** the grid opens zero peer connections and zero transcode leases. Under the
previous design a six-tile grid on an H.265 site cost six WHEP peers and six server transcode leases
per viewer. It now costs none until the user opens a camera.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- Never open a WHEP session from the grid. Fullscreen and camera detail only.
- Never request `quality: 'hd'`. The client type still declares `'hd'`, but the gateway schema is
  `z.enum(['auto', 'sd'])` and would reject it. That client type lives in `src/services/` and is out
  of scope to change.
- A preview that is not running because it is offscreen or backgrounded is **paused**, never offline.
  "Camera unavailable" is reserved for a camera that genuinely failed.
- Always release the WHEP session and its compatibility lease on unmount. A leaked lease is a leaked
  server transcode.
- Reuse `NativeLiveGridPlaybackPool`, `useNativeSdPreview` and `NativeLiveVideoSurface` from
  `src/native/`. They are working, tested, and out of scope to modify — import, do not fork.

## Interfaces consumed from existing runtime

| Symbol | Module | Shape |
| --- | --- | --- |
| `useNativeSdPreview` | `src/native/hooks/useNativeSdPreview` | `({ active, agentId, apiBaseUrl, cameraId, requestTicket }) => { imageUri?: string; status: 'live' \| 'stale' \| 'unavailable'; lastFrameAt?: number }` |
| `NativeLiveGridPlaybackPool` | `src/native/media/nativeLiveGridPlaybackPool` | `.start(camera, onRemoteStreamUrl)`, `.stop(camera)`, `.stopAll()` |
| `NativeLiveVideoSurface` | `src/native/media/NativeLiveVideoSurface` | props include `streamUrl`, `onClose`, `cameraLabel`, `locationLabel`, `sessionState`, `onTeardown` |
| `requestSdPreviewTicket` | `VeyvizApiPorts` | `(session, { agentId, cameraId }) => MobileApiResult<{ ticket: string; expiresInMs: number }>` |
| `getLiveGroups` | `VeyvizApiPorts` | `(session, query?) => MobileApiResult<CanonicalCamera[]>` |
| `getCameraDetail` | `VeyvizApiPorts` | `(session, cameraId) => MobileApiResult<CanonicalCamera>` |

## File Structure

```
apps/mobile/src/redesign-v2/
  live/
    codecCapability.ts                  does this device offer H.265 in a WebRTC offer?
    liveProjection.ts                   pure: cameras -> grouped grid model
    previewPolicy.ts                    pure: decides when a tile may stream
    components/
      CameraPreviewCard.tsx  index.ts
    LiveGridScreen.tsx
    FullscreenLiveScreen.tsx
    CameraDetailScreen.tsx
    LiveNavigator.tsx
    useLiveCameras.ts
```

---

## Task 1: Device codec capability probe

Settles empirically whether H.265 direct play is available on this transport, before anyone argues
about transcode cost.

**Mirrors the web app.** `apps/web/components/live/sd-playback-surface.tsx:72` already solves this
with `browserCanOfferH265WebRtc()`: it opens a throwaway `RTCPeerConnection`, generates an offer, and
tests the SDP for `H265|HEVC`. Web names the outcome `browser_lacks_h265_webrtc_offer` and only takes
the `sd_h264` transcode lease when that probe returns false.

Use the same technique rather than `RTCRtpReceiver.getCapabilities()`. `getCapabilities` reports what
the stack claims; the generated offer reports what it will actually put on the table, which is what
the server negotiates against. Matching web also means both applications answer the H.265 question
identically.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/codecCapability.ts`
- Test: `apps/mobile/src/redesign-v2/live/codecCapability.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export function sdpOffersH265(sdp: string | null | undefined): boolean;
export function describeH265Support(offersH265: boolean): string;
export function probeH265Offer(
  createPeerConnection: () => {
    addTransceiver: (kind: string, init: { direction: string }) => unknown;
    createOffer: (options?: unknown) => Promise<{ sdp?: string }>;
    close: () => void;
  },
): Promise<boolean>;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/codecCapability.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { sdpOffersH265, describeH265Support, probeH265Offer } = loadServiceModule(
  '../redesign-v2/live/codecCapability.ts',
);

const H264_ONLY_SDP = [
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
  'a=rtpmap:96 VP8/90000',
  'a=rtpmap:97 H264/90000',
].join('\n');

const H265_SDP = [
  'm=video 9 UDP/TLS/RTP/SAVPF 96 98',
  'a=rtpmap:96 H264/90000',
  'a=rtpmap:98 H265/90000',
].join('\n');

function createPeer(sdp, behaviour = 'ok') {
  const calls = { closed: 0, transceivers: [] };
  return {
    calls,
    peer: () => ({
      addTransceiver: (kind, init) => calls.transceivers.push([kind, init]),
      createOffer: async () => {
        if (behaviour === 'throw') throw new Error('offer failed');
        return { sdp };
      },
      close: () => {
        calls.closed += 1;
      },
    }),
  };
}

test('an offer without H265 is recognised as unsupported', () => {
  assert.equal(sdpOffersH265(H264_ONLY_SDP), false);
});

test('an offer carrying H265 or HEVC is recognised as supported', () => {
  assert.equal(sdpOffersH265(H265_SDP), true);
  assert.equal(sdpOffersH265('a=rtpmap:98 HEVC/90000'), true);
  assert.equal(sdpOffersH265('a=rtpmap:98 h265/90000'), true);
});

test('a missing or empty offer claims nothing', () => {
  assert.equal(sdpOffersH265(undefined), false);
  assert.equal(sdpOffersH265(null), false);
  assert.equal(sdpOffersH265(''), false);
});

test('the probe asks for a receive-only video transceiver, as the web app does', async () => {
  const { peer, calls } = createPeer(H265_SDP);
  await probeH265Offer(peer);
  assert.deepEqual(calls.transceivers, [['video', { direction: 'recvonly' }]]);
});

test('the probe reports what the offer actually contained', async () => {
  assert.equal(await probeH265Offer(createPeer(H265_SDP).peer), true);
  assert.equal(await probeH265Offer(createPeer(H264_ONLY_SDP).peer), false);
});

test('the throwaway connection is always closed, including on failure', async () => {
  const ok = createPeer(H265_SDP);
  await probeH265Offer(ok.peer);
  assert.equal(ok.calls.closed, 1);

  const failed = createPeer(null, 'throw');
  assert.equal(await probeH265Offer(failed.peer), false);
  assert.equal(failed.calls.closed, 1);
});

test('the description states the finding plainly for a support readout', () => {
  assert.match(describeH265Support(false), /not available/);
  assert.match(describeH265Support(true), /available/);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/codecCapability.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/live/codecCapability.ts

// What the WebRTC stack will negotiate is a different question from what the chipset
// can decode. A phone with a hardware HEVC decoder still cannot receive H.265 over
// WebRTC unless the stack offers it in SDP.
//
// This mirrors browserCanOfferH265WebRtc() in
// apps/web/components/live/sd-playback-surface.tsx so both applications answer the
// question the same way: generate a real offer and read what it actually contains,
// rather than trusting a capability list.

type ProbePeerConnection = {
  addTransceiver: (kind: string, init: { direction: string }) => unknown;
  createOffer: (options?: unknown) => Promise<{ sdp?: string }>;
  close: () => void;
};

export function sdpOffersH265(sdp: string | null | undefined): boolean {
  return /(?:H265|HEVC)/i.test(sdp ?? '');
}

export async function probeH265Offer(
  createPeerConnection: () => ProbePeerConnection,
): Promise<boolean> {
  let peer: ProbePeerConnection | null = null;
  try {
    peer = createPeerConnection();
    peer.addTransceiver('video', { direction: 'recvonly' });
    const offer = await peer.createOffer({ offerToReceiveVideo: true });
    return sdpOffersH265(offer.sdp);
  } catch {
    // A probe that cannot run proves nothing, so claim no support and let the server
    // keep converting. Failing closed here costs a transcode, never a black screen.
    return false;
  } finally {
    // The connection never carries media; close it whatever happened.
    peer?.close();
  }
}

export function describeH265Support(offersH265: boolean): string {
  return offersH265
    ? 'H.265 is available on this device for live video.'
    : 'H.265 is not available on this device for live video, so H.265 cameras are converted first.';
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/codecCapability.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Measure on the Galaxy F22 and record the result**

  Add a temporary probe in `RedesignV2App` guarded by `__DEV__`:

```ts
if (__DEV__) {
  const { RTCPeerConnection } = require('react-native-webrtc');
  void probeH265Offer(() => new RTCPeerConnection()).then((offersH265) => {
    console.log('[veyviz] h265 offered by this device:', offersH265);
  });
}
```

  Run on the device, capture the output, then remove the temporary probe.

  Record the verdict in `apps/mobile/src/redesign-v2/README.md` under a `Live video` heading:

  - **If false** — the gateway's unconditional H.265-to-H.264 conversion in `nativePlaybackVariant`
    is correct for this transport. No backend change is warranted. Record that the question is
    settled, and why, so it is not relitigated.
  - **If true** — the device can take H.265 directly, and the conversion is wasted server cost on
    every H.265 camera. Raise a separate scoped proposal to accept a device capability on the
    stream-token request and honour it in `nativePlaybackVariant`, mirroring how the web app feeds
    `browserOffersH265` into `shouldKeepSdH264LeaseForPlayback`. That change lives in
    `services/api-gateway` and is outside this plan's boundary — do not make it here.

- [ ] **Step 6: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/src/redesign-v2/README.md apps/mobile/package.json
git commit -m "feat(mobile): probe whether this device offers H.265 for live video"
```

---

## Task 2: Preview policy

Decides when a tile is allowed to stream. Pure, so every combination is provable without a device.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/previewPolicy.ts`
- Test: `apps/mobile/src/redesign-v2/live/previewPolicy.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export type PreviewReason = 'streaming' | 'offscreen' | 'screen-inactive' | 'app-background' | 'not-permitted';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
}): PreviewDecision;

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: 'live' | 'stale' | 'unavailable',
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string };
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/previewPolicy.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { decidePreview, previewStatusLabel } = loadServiceModule(
  '../redesign-v2/live/previewPolicy.ts',
);

const watching = { visible: true, screenFocused: true, appActive: true, liveEnabled: true };

test('a tile streams only while it is genuinely being watched', () => {
  assert.deepEqual(decidePreview(watching), { active: true, reason: 'streaming' });
});

test('every way of not watching stops the stream', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).active, false);
  assert.equal(decidePreview({ ...watching, screenFocused: false }).active, false);
  assert.equal(decidePreview({ ...watching, appActive: false }).active, false);
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).active, false);
});

test('the reason distinguishes offscreen from backgrounded, so the label can be honest', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).reason, 'offscreen');
  assert.equal(decidePreview({ ...watching, screenFocused: false }).reason, 'screen-inactive');
  assert.equal(decidePreview({ ...watching, appActive: false }).reason, 'app-background');
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).reason, 'not-permitted');
});

test('a stopped preview reads as paused and never as offline', () => {
  const label = previewStatusLabel({ active: false, reason: 'offscreen' }, 'unavailable');
  assert.equal(label.label, 'Live view paused');
  assert.notEqual(label.tone, 'danger');
});

test('a genuinely failed camera reads as unavailable', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'unavailable');
  assert.equal(label.label, 'Camera unavailable');
  assert.equal(label.tone, 'danger');
});

test('a running preview that has not painted yet reads as connecting', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'stale');
  assert.equal(label.label, 'Reconnecting');
  assert.equal(label.tone, 'warning');
});

test('a healthy running preview reads as live', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'live');
  assert.equal(label.label, 'Live');
  assert.equal(label.tone, 'healthy');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/previewPolicy.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/live/previewPolicy.ts
export type PreviewReason =
  | 'streaming' | 'offscreen' | 'screen-inactive' | 'app-background' | 'not-permitted';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

export type PreviewFeedStatus = 'live' | 'stale' | 'unavailable';

// A tile streams only while all four conditions hold. Anything else stops the socket,
// which is what keeps unwatched cameras from costing bandwidth and server work.
export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
}): PreviewDecision {
  if (!input.liveEnabled) return { active: false, reason: 'not-permitted' };
  if (!input.appActive) return { active: false, reason: 'app-background' };
  if (!input.screenFocused) return { active: false, reason: 'screen-inactive' };
  if (!input.visible) return { active: false, reason: 'offscreen' };
  return { active: true, reason: 'streaming' };
}

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string } {
  // A preview we chose to stop is paused. Calling it offline would blame the camera
  // for a decision the application made.
  if (!decision.active) {
    return { label: 'Live view paused', tone: 'neutral', icon: 'pause-circle-outline' };
  }
  if (feedStatus === 'live') return { label: 'Live', tone: 'healthy', icon: 'fiber-manual-record' };
  if (feedStatus === 'stale') return { label: 'Reconnecting', tone: 'warning', icon: 'sync' };
  return { label: 'Camera unavailable', tone: 'danger', icon: 'videocam-off' };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/previewPolicy.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/package.json
git commit -m "feat(mobile): stream live previews only while genuinely watched"
```

---

## Task 3: Live camera projection

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/liveProjection.ts`
- Test: `apps/mobile/src/redesign-v2/live/liveProjection.contract.test.mjs`

**Interfaces:**
- Consumes: `readBoolean`, `readString` from `../state/records`.
- Produces:

```ts
export type LiveCamera = {
  id: string;
  cameraId: string;
  resourceId: string | null;
  agentId: string | null;
  name: string;
  location: string;
  online: boolean | null;
};

export type LiveGroup = { key: string; title: string; cameras: LiveCamera[] };

export function projectLiveCameras(rows: unknown[]): LiveCamera[];
export function groupLiveCameras(cameras: readonly LiveCamera[]): LiveGroup[];
export function filterLiveCameras(cameras: readonly LiveCamera[], search: string): LiveCamera[];
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/liveProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/live/liveProjection.ts');

test('a camera without a name is dropped rather than shown as an identifier', () => {
  assert.deepEqual(m.projectLiveCameras([{ cameraId: 'cam-uuid-1' }]), []);
});

test('a camera without a camera identifier cannot be streamed and is dropped', () => {
  assert.deepEqual(m.projectLiveCameras([{ name: 'Main Gate' }]), []);
});

test('a usable camera carries what the preview socket needs', () => {
  const [camera] = m.projectLiveCameras([{
    id: 'row-1', cameraId: 'cam-1', resourceId: 'res-1', agentId: 'agent-1',
    name: 'Main Gate', siteName: 'Warehouse', zoneName: 'Entrance', online: true,
  }]);
  assert.equal(camera.cameraId, 'cam-1');
  assert.equal(camera.agentId, 'agent-1');
  assert.equal(camera.resourceId, 'res-1');
  assert.equal(camera.location, 'Warehouse · Entrance');
  assert.equal(camera.online, true);
});

test('unknown online state stays unknown and is not assumed offline', () => {
  const [camera] = m.projectLiveCameras([{ cameraId: 'c1', name: 'Rear Door' }]);
  assert.equal(camera.online, null);
});

test('cameras group under their human zone, not an identifier', () => {
  const groups = m.groupLiveCameras(m.projectLiveCameras([
    { cameraId: 'c1', name: 'Main Gate', siteName: 'Warehouse', zoneName: 'Entrance' },
    { cameraId: 'c2', name: 'Bay 1', siteName: 'Warehouse', zoneName: 'Loading' },
    { cameraId: 'c3', name: 'Bay 2', siteName: 'Warehouse', zoneName: 'Loading' },
  ]));
  assert.deepEqual(groups.map((g) => g.title), ['Entrance', 'Loading']);
  assert.equal(groups[1].cameras.length, 2);
});

test('cameras with no zone fall into a named catch-all, never a blank heading', () => {
  const groups = m.groupLiveCameras(m.projectLiveCameras([
    { cameraId: 'c1', name: 'Main Gate', siteName: 'Warehouse' },
  ]));
  assert.equal(groups[0].title, 'Other cameras');
});

test('search matches camera name and location, case-insensitively', () => {
  const cameras = m.projectLiveCameras([
    { cameraId: 'c1', name: 'Main Gate', siteName: 'Warehouse' },
    { cameraId: 'c2', name: 'Bay 1', siteName: 'Showroom' },
  ]);
  assert.deepEqual(m.filterLiveCameras(cameras, 'main').map((c) => c.cameraId), ['c1']);
  assert.deepEqual(m.filterLiveCameras(cameras, 'SHOWROOM').map((c) => c.cameraId), ['c2']);
  assert.equal(m.filterLiveCameras(cameras, '').length, 2);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/liveProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/live/liveProjection.ts
import { readBoolean, readString } from '../state/records';

export type LiveCamera = {
  id: string;
  cameraId: string;
  resourceId: string | null;
  agentId: string | null;
  name: string;
  location: string;
  online: boolean | null;
  zone: string | null;
};

export type LiveGroup = { key: string; title: string; cameras: LiveCamera[] };

const UNGROUPED = 'Other cameras';

export function projectLiveCameras(rows: unknown[]): LiveCamera[] {
  const cameras: LiveCamera[] = [];
  for (const row of rows) {
    const cameraId = readString(row, 'cameraId', 'camera_id', 'id');
    const name = readString(row, 'name', 'label');
    // Without a name we could only show an identifier; without a cameraId we could not
    // stream it. Either way the tile would be useless, so it is omitted.
    if (!cameraId || !name) continue;

    const site = readString(row, 'siteName', 'site');
    const zone = readString(row, 'zoneName', 'zone');

    cameras.push({
      id: readString(row, 'id') ?? cameraId,
      cameraId,
      resourceId: readString(row, 'resourceId'),
      agentId: readString(row, 'agentId'),
      name,
      location: [site, zone].filter(Boolean).join(' · '),
      online: readBoolean(row, 'online'),
      zone,
    });
  }
  return cameras;
}

export function groupLiveCameras(cameras: readonly LiveCamera[]): LiveGroup[] {
  const groups = new Map<string, LiveGroup>();
  for (const camera of cameras) {
    const title = camera.zone ?? UNGROUPED;
    const existing = groups.get(title);
    if (existing) existing.cameras.push(camera);
    else groups.set(title, { key: title, title, cameras: [camera] });
  }
  // Named zones first in alphabetical order, with the catch-all last.
  return [...groups.values()].sort((left, right) => {
    if (left.title === UNGROUPED) return 1;
    if (right.title === UNGROUPED) return -1;
    return left.title.localeCompare(right.title);
  });
}

export function filterLiveCameras(
  cameras: readonly LiveCamera[],
  search: string,
): LiveCamera[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...cameras];
  return cameras.filter(
    (camera) =>
      camera.name.toLowerCase().includes(needle) ||
      camera.location.toLowerCase().includes(needle),
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/liveProjection.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/package.json
git commit -m "feat(mobile): project and group live cameras by human location"
```

---

## Task 4: CameraPreviewCard

The tile. Streams the MJPEG substream only when the policy says it may.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx`
- Create: `apps/mobile/src/redesign-v2/live/components/index.ts`
- Test: `apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx`

**Interfaces:**
- Consumes: `useNativeSdPreview`, `decidePreview`, `previewStatusLabel`, `StatusPill`, `useTheme`,
  `LiveCamera`.
- Produces:
  - `CameraPreviewCard({ camera, visible, screenFocused, appActive, liveEnabled, requestTicket, apiBaseUrl, onPress })`
    where `onPress: (camera: LiveCamera, lastFrameUri: string | undefined) => void` — the tile hands
    its most recent frame to the caller so fullscreen can use it as an instant poster.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CameraPreviewCard } from '../../../src/redesign-v2/live/components';

jest.mock('../../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: jest.fn(() => ({ status: 'live', imageUri: 'data:image/jpeg;base64,AAA' })),
}));

const { useNativeSdPreview } = require('../../../src/native/hooks/useNativeSdPreview');

const camera = {
  id: 'c1', cameraId: 'c1', resourceId: 'r1', agentId: 'a1',
  name: 'Main Gate', location: 'Warehouse · Entrance', online: true, zone: 'Entrance',
};

const props = {
  camera,
  visible: true,
  screenFocused: true,
  appActive: true,
  liveEnabled: true,
  apiBaseUrl: 'https://app.veyviz.com/api',
  requestTicket: jest.fn(),
  onPress: jest.fn(),
};

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('CameraPreviewCard', () => {
  beforeEach(() => {
    useNativeSdPreview.mockClear();
    useNativeSdPreview.mockReturnValue({ status: 'live', imageUri: 'data:image/jpeg;base64,AAA' });
  });

  it('names the camera and its human location, never an identifier', () => {
    const view = wrap(<CameraPreviewCard {...props} />);
    expect(view.getByText('Main Gate')).toBeTruthy();
    expect(view.getByText('Warehouse · Entrance')).toBeTruthy();
    expect(view.queryByText('c1')).toBeNull();
  });

  it('streams while watched', () => {
    wrap(<CameraPreviewCard {...props} />);
    expect(useNativeSdPreview).toHaveBeenCalledWith(expect.objectContaining({ active: true }));
  });

  it('stops streaming when scrolled offscreen and says paused, not offline', () => {
    useNativeSdPreview.mockReturnValue({ status: 'unavailable' });
    const view = wrap(<CameraPreviewCard {...props} visible={false} />);
    expect(useNativeSdPreview).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(view.getByText('Live view paused')).toBeTruthy();
    expect(view.queryByText('Camera unavailable')).toBeNull();
  });

  it('stops streaming when the app is backgrounded', () => {
    wrap(<CameraPreviewCard {...props} appActive={false} />);
    expect(useNativeSdPreview).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
  });

  it('reports a genuinely failed camera as unavailable', () => {
    useNativeSdPreview.mockReturnValue({ status: 'unavailable' });
    const view = wrap(<CameraPreviewCard {...props} />);
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('never renders a blank black tile', () => {
    useNativeSdPreview.mockReturnValue({ status: 'unavailable' });
    const view = wrap(<CameraPreviewCard {...props} />);
    expect(view.getByLabelText('No picture available from Main Gate')).toBeTruthy();
  });

  it('hands its latest frame to the caller on tap, for use as a poster', () => {
    const view = wrap(<CameraPreviewCard {...props} />);
    fireEvent.press(view.getByRole('button'));
    expect(props.onPress).toHaveBeenCalledWith(camera, 'data:image/jpeg;base64,AAA');
  });

  it('still opens a camera that has no frame yet', () => {
    useNativeSdPreview.mockReturnValue({ status: 'unavailable' });
    const view = wrap(<CameraPreviewCard {...props} />);
    fireEvent.press(view.getByRole('button'));
    expect(props.onPress).toHaveBeenCalledWith(camera, undefined);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/camera-preview-card.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx
import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import type { MobileApiResult } from '../../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../../services/veyvizPorts';
import { useNativeSdPreview } from '../../../native/hooks/useNativeSdPreview';
import { StatusPill } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { decidePreview, previewStatusLabel } from '../previewPolicy';
import type { LiveCamera } from '../liveProjection';

export function CameraPreviewCard({
  camera, visible, screenFocused, appActive, liveEnabled, apiBaseUrl, requestTicket, onPress,
}: {
  camera: LiveCamera;
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
  apiBaseUrl: string;
  requestTicket: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  onPress: (camera: LiveCamera, lastFrameUri: string | undefined) => void;
}) {
  const theme = useTheme();
  const decision = decidePreview({ visible, screenFocused, appActive, liveEnabled });

  // The socket opens and closes with `active`. An unwatched tile costs nothing.
  const preview = useNativeSdPreview({
    active: decision.active,
    agentId: camera.agentId ?? undefined,
    apiBaseUrl,
    cameraId: camera.cameraId,
    requestTicket: () => requestTicket(camera),
  });

  const status = previewStatusLabel(decision, preview.status);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${camera.name}. ${camera.location}. ${status.label}`}
      // The tile's most recent frame travels with the tap, so fullscreen can paint
      // it immediately instead of showing black while WebRTC negotiates.
      onPress={() => onPress(camera, preview.imageUri)}
      style={({ pressed }) => ({
        flex: 1,
        overflow: 'hidden',
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View style={{ aspectRatio: 16 / 9, backgroundColor: theme.color.surface2 }}>
        {preview.imageUri ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: preview.imageUri }}
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          // Never a blank black rectangle: state plainly that there is no picture.
          <View
            accessible
            accessibilityLabel={`No picture available from ${camera.name}`}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
          >
            <MaterialIcons
              name={(decision.active ? 'hourglass-empty' : 'pause-circle-outline') as never}
              size={28}
              color={theme.color.text3}
            />
          </View>
        )}

        {/* Contrast surface so the label never sits directly on busy video. */}
        <View style={{
          position: 'absolute',
          left: 0, right: 0, bottom: 0,
          padding: theme.spacing.xs,
          backgroundColor: theme.color.scrim,
        }}>
          <StatusPill icon={status.icon} label={status.label} tone={status.tone} />
        </View>
      </View>

      <View style={{ padding: theme.spacing.xs, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.label,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {camera.name}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          {camera.location}
        </Text>
      </View>
    </Pressable>
  );
}
```

```ts
// apps/mobile/src/redesign-v2/live/components/index.ts
export { CameraPreviewCard } from './CameraPreviewCard';
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/camera-preview-card.render.test.tsx`
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 camera preview tile streaming only while watched"
```

---

## Task 5: Live grid screen

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx`
- Test: `apps/mobile/tests/render/v2/live-grid.render.test.tsx`

**Interfaces:**
- Consumes: `AppShell`, `TextField`, `ResourceBoundary`, `SectionHeader`, `CameraPreviewCard`,
  `groupLiveCameras`, `filterLiveCameras`, `useCapability`.
- Produces:
  - `LiveGridScreen({ state, sites, apiBaseUrl, requestTicket, onOpenCamera, onOpenAccount, onRetry, screenFocused, appActive })`
    where `state: ResourceState<LiveCamera[]>`.

  Column count is derived from width: 2 below 600dp, 3 at or above.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/live-grid.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';

jest.mock('../../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: jest.fn(() => ({ status: 'live', imageUri: 'data:image/jpeg;base64,AAA' })),
}));

const cameras = [
  {
    id: 'c1', cameraId: 'c1', resourceId: 'r1', agentId: 'a1',
    name: 'Main Gate', location: 'Warehouse · Entrance', online: true, zone: 'Entrance',
  },
  {
    id: 'c2', cameraId: 'c2', resourceId: 'r2', agentId: 'a2',
    name: 'Bay 1', location: 'Warehouse · Loading', online: false, zone: 'Loading',
  },
];

const props = {
  sites: [],
  apiBaseUrl: 'https://app.veyviz.com/api',
  requestTicket: jest.fn(),
  onOpenCamera: jest.fn(),
  onOpenAccount: jest.fn(),
  onRetry: jest.fn(),
  screenFocused: true,
  appActive: true,
};

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('LiveGridScreen', () => {
  it('groups cameras under their human zone headings', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Entrance')).toBeTruthy();
    expect(view.getByText('Loading')).toBeTruthy();
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('says there are no cameras rather than showing an empty grid', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('No cameras here')).toBeTruthy();
  });

  it('reports offline honestly instead of an empty camera list', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'offline', data: null, error: null, truncated: null }}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });

  it('tells the user plainly when live is not available to them', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
      [],
    );
    expect(view.getByText('Live view is not available here')).toBeTruthy();
    expect(view.queryByText('Main Gate')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/live-grid.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx
import React, { useMemo, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';
import {
  AppShell, EmptyState, ResourceBoundary, SectionHeader, TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import { CameraPreviewCard } from './components';
import { filterLiveCameras, groupLiveCameras, type LiveCamera } from './liveProjection';

const TABLET_BREAKPOINT = 600;

export function LiveGridScreen({
  state, sites, apiBaseUrl, requestTicket, onOpenCamera, onOpenAccount, onRetry,
  screenFocused, appActive,
}: {
  state: ResourceState<LiveCamera[]>;
  sites: Array<{ id: string; name: string }>;
  apiBaseUrl: string;
  requestTicket: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  onOpenCamera: (camera: LiveCamera, lastFrameUri: string | undefined) => void;
  onOpenAccount: () => void;
  onRetry: () => void;
  screenFocused: boolean;
  appActive: boolean;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const liveEnabled = useCapability('live');
  const [search, setSearch] = useState('');
  const columns = width >= TABLET_BREAKPOINT ? 3 : 2;

  const groups = useMemo(
    () => groupLiveCameras(filterLiveCameras(state.data ?? [], search)),
    [state.data, search],
  );

  if (!liveEnabled) {
    return (
      <AppShell title="Live" sites={sites} onOpenAccount={onOpenAccount}>
        <EmptyState
          icon="videocam-off"
          title="Live view is not available here"
          body="This workspace does not include live camera viewing."
        />
      </AppShell>
    );
  }

  return (
    <AppShell title="Live" sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <TextField label="Search cameras" onChangeText={setSearch} value={search} />

        <ResourceBoundary
          state={state}
          emptyTitle="No cameras here"
          emptyBody="No cameras are set up for the places you can see."
          onRetry={onRetry}
        >
          {() => (
            <View style={{ gap: theme.spacing.md }}>
              {groups.map((group) => (
                <View key={group.key} style={{ gap: theme.spacing.xs }}>
                  <SectionHeader title={group.title} />
                  <View style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: theme.spacing.xs,
                  }}>
                    {group.cameras.map((camera) => (
                      <View
                        key={camera.id}
                        style={{ width: `${100 / columns}%`, padding: theme.spacing.xxs / 2 }}
                      >
                        <CameraPreviewCard
                          apiBaseUrl={apiBaseUrl}
                          appActive={appActive}
                          camera={camera}
                          liveEnabled={liveEnabled}
                          onPress={onOpenCamera}
                          requestTicket={requestTicket}
                          screenFocused={screenFocused}
                          visible
                        />
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
```

  Every rendered tile is inside the scroll viewport in this first version, so `visible` is `true`;
  `screenFocused` and `appActive` still gate the sockets. Task 8 replaces the `ScrollView` with a
  `FlatList` driving real per-tile visibility.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/live-grid.render.test.tsx`
  Expected: PASS — four tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 live grid with substream tiles"
```

---

## Task 6: Fullscreen live

The only place a WHEP session is ever opened.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/useWhepSession.ts`
- Create: `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx`
- Test: `apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx`

**Interfaces:**
- Consumes: `NativeLiveGridPlaybackPool`, `NativeLiveVideoSurface`, `previewStatusLabel`.
- Produces:
  - `useWhepSession({ pool, camera, enabled }): { streamUrl: string | undefined; sessionState: 'connecting' | 'live' | 'recovering' | 'unavailable'; message: string | null; retry: () => void }`
  - `FullscreenLiveScreen({ camera, pool, posterUri, onClose, onOpenDetail })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { FullscreenLiveScreen } from '../../../src/redesign-v2/live/FullscreenLiveScreen';

const camera = {
  id: 'c1', cameraId: 'c1', resourceId: 'r1', agentId: 'a1',
  name: 'Main Gate', location: 'Warehouse · Entrance', online: true, zone: 'Entrance',
};

function createPool(behaviour: 'ok' | 'fail') {
  return {
    start: jest.fn(async (_camera, onRemoteStreamUrl) => {
      if (behaviour === 'fail') {
        return { ok: false, error: { code: 'unavailable', message: 'no', retryable: true }, meta: {} };
      }
      onRemoteStreamUrl('stream://main-gate');
      return { ok: true, data: { cameraId: 'c1', status: 'connected' }, meta: {} };
    }),
    stop: jest.fn(async () => undefined),
    stopAll: jest.fn(async () => undefined),
  };
}

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('FullscreenLiveScreen', () => {
  it('opens exactly one live session for the camera', async () => {
    const pool = createPool('ok');
    wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri="data:image/jpeg;base64,AAA"
        onClose={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    await waitFor(() => expect(pool.start).toHaveBeenCalledTimes(1));
  });

  it('releases the session and its lease when it closes', async () => {
    const pool = createPool('ok');
    const view = wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri={undefined}
        onClose={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    await waitFor(() => expect(pool.start).toHaveBeenCalled());
    view.unmount();
    await waitFor(() => expect(pool.stop).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'c1' })));
  });

  it('shows the poster frame immediately so the screen is never blank', () => {
    const pool = createPool('ok');
    const view = wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri="data:image/jpeg;base64,AAA"
        onClose={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Last picture from Main Gate')).toBeTruthy();
  });

  it('reports an unavailable camera in human words with a retry', async () => {
    const pool = createPool('fail');
    const view = wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri={undefined}
        onClose={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    await waitFor(() => expect(view.getByText('Camera unavailable')).toBeTruthy());
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/fullscreen-live.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `useWhepSession.ts`**

```ts
// apps/mobile/src/redesign-v2/live/useWhepSession.ts
import { useCallback, useEffect, useState } from 'react';

import type { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import type { LiveCamera } from './liveProjection';

export type WhepSessionState = 'connecting' | 'live' | 'recovering' | 'unavailable';

export function useWhepSession({
  pool, camera, enabled,
}: {
  pool: NativeLiveGridPlaybackPool;
  camera: LiveCamera;
  enabled: boolean;
}) {
  const [streamUrl, setStreamUrl] = useState<string | undefined>();
  const [sessionState, setSessionState] = useState<WhepSessionState>('connecting');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;

    let cancelled = false;
    const identity = {
      resourceId: camera.resourceId ?? camera.cameraId,
      cameraId: camera.cameraId,
      agentId: camera.agentId ?? undefined,
    };

    setSessionState('connecting');
    setStreamUrl(undefined);

    void pool
      .start(identity, (url) => {
        if (!cancelled) {
          setStreamUrl(url);
          setSessionState(url ? 'live' : 'recovering');
        }
      })
      .then((result) => {
        if (!cancelled && !result.ok) setSessionState('unavailable');
      });

    // Always release the peer and its compatibility lease. A leaked lease is a
    // leaked server transcode that nobody is watching.
    return () => {
      cancelled = true;
      void pool.stop(identity);
    };
  }, [pool, camera.resourceId, camera.cameraId, camera.agentId, enabled, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { streamUrl, sessionState, retry };
}
```

- [ ] **Step 4: Write `FullscreenLiveScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';

import type { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import { NativeLiveVideoSurface } from '../../native/media/NativeLiveVideoSurface';
import { ErrorState } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { LiveCamera } from './liveProjection';
import { useWhepSession } from './useWhepSession';

export function FullscreenLiveScreen({
  camera, pool, posterUri, onClose, onOpenDetail,
}: {
  camera: LiveCamera;
  pool: NativeLiveGridPlaybackPool;
  posterUri: string | undefined;
  onClose: () => void;
  onOpenDetail: (camera: LiveCamera) => void;
}) {
  const theme = useTheme();
  const { streamUrl, sessionState, retry } = useWhepSession({ pool, camera, enabled: true });

  if (sessionState === 'unavailable') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme.color.bg }}>
        <ErrorState
          title="Camera unavailable"
          body="We could not start live view for this camera."
          onRetry={retry}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      {/* The last substream frame paints instantly, so the screen is never blank
          while WebRTC negotiates. It is replaced the moment live video arrives. */}
      {!streamUrl && posterUri ? (
        <Image
          accessibilityIgnoresInvertColors
          accessibilityLabel={`Last picture from ${camera.name}`}
          resizeMode="contain"
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFillObject}
        />
      ) : null}

      {streamUrl ? (
        <NativeLiveVideoSurface
          cameraLabel={camera.name}
          locationLabel={camera.location}
          onClose={onClose}
          onMore={() => onOpenDetail(camera)}
          onTeardown={() => undefined}
          sessionState={sessionState}
          streamUrl={streamUrl}
        />
      ) : null}
    </View>
  );
}
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/fullscreen-live.render.test.tsx`
  Expected: PASS — four tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): open a live session only in fullscreen, with an instant poster frame"
```

---

## Task 7: Camera detail screen

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx`
- Test: `apps/mobile/tests/render/v2/camera-detail.render.test.tsx`

**Interfaces:**
- Consumes: `AppShell`, `HumanLocationLabel`, `StatusPill`, `MetricCard`, `SecondaryButton`,
  `SectionHeader`, `FreshnessLabel`, `useCapability`.
- Produces:
  - `CameraDetailScreen({ camera, lastSeenAt, sites, onOpenLive, onOpenRecordings, onOpenAlerts, onOpenAccount })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/camera-detail.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { CameraDetailScreen } from '../../../src/redesign-v2/live/CameraDetailScreen';

const camera = {
  id: 'c1', cameraId: 'cam-uuid-1', resourceId: 'res-uuid-1', agentId: 'agent-uuid-1',
  name: 'Main Gate', location: 'Warehouse · Entrance', online: true, zone: 'Entrance',
};

const props = {
  camera,
  lastSeenAt: null,
  sites: [],
  onOpenLive: jest.fn(),
  onOpenRecordings: jest.fn(),
  onOpenAlerts: jest.fn(),
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['live', 'recordings']) =>
  render(
    <ThemeProvider scheme="dark">
      <CapabilityProvider granted={granted}>
        <ScopeProvider>{node}</ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>,
  );

describe('CameraDetailScreen', () => {
  it('shows the camera and its human location chain', () => {
    const view = wrap(<CameraDetailScreen {...props} />);
    expect(view.getByText('Main Gate')).toBeTruthy();
    expect(view.getByText('Warehouse · Entrance')).toBeTruthy();
  });

  it('never shows raw identifiers to a normal user', () => {
    const view = wrap(<CameraDetailScreen {...props} />);
    expect(view.queryByText('cam-uuid-1')).toBeNull();
    expect(view.queryByText('agent-uuid-1')).toBeNull();
    expect(view.queryByText('res-uuid-1')).toBeNull();
  });

  it('does not invent a last-seen time', () => {
    const view = wrap(<CameraDetailScreen {...props} />);
    expect(view.getByText('Last seen — unknown')).toBeTruthy();
  });

  it('hides recordings when the workspace cannot use them', () => {
    const view = wrap(<CameraDetailScreen {...props} />, ['live']);
    expect(view.queryByRole('button', { name: 'View recordings' })).toBeNull();
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/camera-detail.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell, FreshnessLabel, HumanLocationLabel, SecondaryButton, SectionHeader, StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { LiveCamera } from './liveProjection';

export function CameraDetailScreen({
  camera, lastSeenAt, sites, onOpenLive, onOpenRecordings, onOpenAlerts, onOpenAccount,
}: {
  camera: LiveCamera;
  lastSeenAt: string | null;
  sites: Array<{ id: string; name: string }>;
  onOpenLive: (camera: LiveCamera) => void;
  onOpenRecordings: (camera: LiveCamera) => void;
  onOpenAlerts: (camera: LiveCamera) => void;
  onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');

  const health =
    camera.online === true
      ? { tone: 'healthy' as const, icon: 'check-circle', label: 'Working normally' }
      : camera.online === false
        ? { tone: 'danger' as const, icon: 'videocam-off', label: 'Camera unavailable' }
        : { tone: 'neutral' as const, icon: 'help-outline', label: 'Status unknown' };

  const [site, zone] = camera.location.split(' · ');

  return (
    <AppShell title={camera.name} sites={sites} onOpenAccount={onOpenAccount}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}>
          {camera.name}
        </Text>

        {/* Human location chain only. Camera, agent and resource identifiers are never rendered. */}
        <HumanLocationLabel site={site ?? ''} zone={zone} />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
          <StatusPill icon={health.icon} label={health.label} tone={health.tone} />
          <FreshnessLabel observedAt={lastSeenAt} />
        </View>

        <SectionHeader title="What you can do" />
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(camera)} />
        ) : null}
        {recordingsEnabled ? (
          <SecondaryButton label="View recordings" onPress={() => onOpenRecordings(camera)} />
        ) : null}
        <SecondaryButton label="View alerts for this camera" onPress={() => onOpenAlerts(camera)} />
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/camera-detail.render.test.tsx`
  Expected: PASS — four tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 camera detail screen"
```

---

## Task 8: Live navigator, real visibility, and wiring

Replaces the grid's `ScrollView` with a `FlatList` so `visible` reflects genuine viewport
membership, and mounts the tab.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/useLiveCameras.ts`
- Create: `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Test: `apps/mobile/tests/render/v2/live-navigator.render.test.tsx`

**Interfaces:**
- Produces:
  - `useLiveCameras({ api, session, siteId }): ResourceState<LiveCamera[]> & { reload: () => void }`
  - `LiveNavigator({ api, session, sessions, workspaces, activeWorkspaceId, onSelectWorkspace, onSignOut })`

- [ ] **Step 1: Convert the grid to a `FlatList` with real visibility**

  In `LiveGridScreen.tsx`, replace the `ScrollView` body with a `FlatList` over the flattened
  group rows, and track viewport membership:

```tsx
const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(new Set());

const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 40 }).current;

const onViewableItemsChanged = useRef(
  ({ viewableItems }: { viewableItems: Array<{ key?: string }> }) => {
    setVisibleIds(new Set(viewableItems.map((item) => item.key).filter(Boolean) as string[]));
  },
).current;
```

  Pass `visible={visibleIds.has(camera.id)}` to each `CameraPreviewCard`. A tile scrolled out of the
  viewport therefore closes its socket, which is the whole point of the design.

  `onViewableItemsChanged` and `viewabilityConfig` must be stable refs; React Native throws if either
  identity changes between renders.

- [ ] **Step 2: Add a render test for scroll-driven pausing**

```tsx
// append to apps/mobile/tests/render/v2/live-grid.render.test.tsx
  it('pauses a tile once it scrolls out of the viewport', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
    );
    const list = view.UNSAFE_getByType(require('react-native').FlatList);
    list.props.onViewableItemsChanged({ viewableItems: [{ key: 'c1' }] });
    expect(view.getAllByText('Live view paused').length).toBeGreaterThan(0);
  });
```

- [ ] **Step 3: Write `useLiveCameras.ts`**

```ts
// apps/mobile/src/redesign-v2/live/useLiveCameras.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useResource } from '../state/useResource';
import { projectLiveCameras, type LiveCamera } from './liveProjection';

export function useLiveCameras(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  siteId?: string;
}) {
  const { api, session, siteId } = input;

  const loader = useCallback(async () => {
    const result = await api.getLiveGroups(session, siteId ? { siteId } : undefined);
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const, data: projectLiveCameras(result.data) };
  }, [api, session, siteId]);

  return useResource<LiveCamera[]>(loader, {
    deps: [siteId],
    isEmpty: (cameras) => cameras.length === 0,
  });
}
```

- [ ] **Step 4: Write `LiveNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/live/LiveNavigator.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import type { NativeMobileSessionRuntime } from '../../services/mobileSessionRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { useScope } from '../state/ScopeContext';
import { CameraDetailScreen } from './CameraDetailScreen';
import { FullscreenLiveScreen } from './FullscreenLiveScreen';
import { LiveGridScreen } from './LiveGridScreen';
import { useLiveCameras } from './useLiveCameras';
import type { LiveCamera } from './liveProjection';

const Stack = createNativeStackNavigator();

export function LiveNavigator({
  api, session, sessions, onOpenAccount,
}: {
  api: VeyvizApiPorts;
  session: AuthSession;
  sessions: NativeMobileSessionRuntime;
  onOpenAccount: () => void;
}) {
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const state = useLiveCameras({ api, session, siteId });
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [camera, setCamera] = useState<LiveCamera | null>(null);
  const [posterUri, setPosterUri] = useState<string | undefined>(undefined);

  // A single pool for the whole tab. Fullscreen is the only consumer.
  const pool = useMemo(
    () => new NativeLiveGridPlaybackPool({ api, sessions, maxSessions: 1 }),
    [api, sessions],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => subscription.remove();
  }, []);

  // Leaving the tab must release any peer the tab still holds.
  useEffect(() => {
    if (!focused) void pool.stopAll();
  }, [focused, pool]);

  useEffect(() => () => void pool.stopAll(), [pool]);

  const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? '';

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="LiveGrid">
        {({ navigation }) => (
          <LiveGridScreen
            apiBaseUrl={apiBaseUrl}
            appActive={appActive}
            onOpenAccount={onOpenAccount}
            onOpenCamera={(selected, lastFrameUri) => {
              setCamera(selected);
              setPosterUri(lastFrameUri);
              navigation.navigate('FullscreenLive');
            }}
            onRetry={state.reload}
            requestTicket={(selected) =>
              api.requestSdPreviewTicket(session, {
                agentId: selected.agentId ?? '',
                cameraId: selected.cameraId,
              })
            }
            screenFocused={focused}
            sites={[]}
            state={state}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="FullscreenLive" options={{ orientation: 'all' }}>
        {({ navigation }) =>
          camera ? (
            <FullscreenLiveScreen
              camera={camera}
              onClose={() => navigation.goBack()}
              onOpenDetail={() => navigation.navigate('CameraDetail')}
              pool={pool}
              posterUri={posterUri}
            />
          ) : null
        }
      </Stack.Screen>

      <Stack.Screen name="CameraDetail">
        {({ navigation }) =>
          camera ? (
            <CameraDetailScreen
              camera={camera}
              lastSeenAt={null}
              onOpenAccount={onOpenAccount}
              onOpenAlerts={() => navigation.navigate('Alerts' as never)}
              onOpenLive={() => navigation.navigate('FullscreenLive')}
              onOpenRecordings={() => navigation.navigate('Recordings' as never)}
              sites={[]}
            />
          ) : null
        }
      </Stack.Screen>
    </Stack.Navigator>
  );
}
```

- [ ] **Step 5: Mount on the Live tab**

  In `AppTabs.tsx`, replace the `Live` placeholder with `LiveNavigator`, threading `api`, `session`,
  `sessions` and `onOpenAccount` from `RedesignV2App`.

- [ ] **Step 6: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 live tab with viewport-driven preview lifecycle"
```

---

## Task 9: Device verification of streaming behaviour

The cost claims in this plan are only real if the sockets actually stop. Verify, do not assume.

- [ ] **Step 1: Confirm tiles stream only while visible**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

  On the Live tab, scroll so some tiles leave the viewport. Confirm offscreen tiles show
  `Live view paused` and that their WebSocket connections close — observe in Flipper, Chrome
  DevTools network inspection, or `adb logcat` for socket close entries.

- [ ] **Step 2: Confirm the grid opens no WHEP sessions and no transcode leases**

  With the grid visible, confirm no request is made to `live/sessions` or
  `live/compatibility-leases`. The grid must be entirely substream. This is the change that removes
  up to six peers and six transcode leases per viewer.

- [ ] **Step 3: Confirm fullscreen opens exactly one session and releases it**

  Open a camera fullscreen. Confirm exactly one `live/sessions` request, and — for an H.265 camera —
  one `compatibility-leases` acquisition. Press Back, then confirm the lease is released and no
  renewal traffic continues.

- [ ] **Step 4: Confirm instant paint**

  Open a camera and confirm a picture is visible immediately from the poster frame rather than a
  black screen, and that it is replaced by live video without a visible gap.

- [ ] **Step 5: Confirm backgrounding stops everything**

  With the Live tab open, background the app. Confirm all preview sockets close, and that returning
  to the foreground resumes only the visible tiles.

- [ ] **Step 6: Record results and commit**

  Append a `Live video` section to `apps/mobile/src/redesign-v2/README.md` recording the codec
  verdict from Task 1 and each verification above.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 live streaming device verification"
```

---

## Task 10: Retain the last frame when a preview drops

The web app falls back to a static snapshot when live playback fails — `fallbackImageUrl` from
`camera.snapshotUrl` in `sd-playback-surface.tsx:127`. **The mobile API has no camera snapshot
route**, so that exact fallback is not buildable inside this boundary. The substream already delivers
real frames, though, so the last one received is a truthful stand-in and needs no new endpoint.

`useNativeSdPreview` drops `imageUri` on its hard failure paths and lives in `src/native/`, which is
out of scope to modify. v2 therefore remembers the last frame itself.

**Files:**
- Create: `apps/mobile/src/redesign-v2/live/useRetainedFrame.ts`
- Modify: `apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx`
- Test: `apps/mobile/src/redesign-v2/live/useRetainedFrame.contract.test.mjs`

**Interfaces:**
- Produces:

```ts
export type RetainedFrame = { uri: string; receivedAt: number } | null;

export function nextRetainedFrame(
  current: RetainedFrame,
  incomingUri: string | undefined,
  now: number,
): RetainedFrame;

export function retainedFrameIsStale(frame: RetainedFrame, now: number): boolean;
export function useRetainedFrame(incomingUri: string | undefined): RetainedFrame;
export const RETAINED_FRAME_STALE_AFTER_MS: 30000;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/useRetainedFrame.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/live/useRetainedFrame.ts');

test('a new frame is retained with the time it arrived', () => {
  assert.deepEqual(m.nextRetainedFrame(null, 'data:image/jpeg;base64,AAA', 1000), {
    uri: 'data:image/jpeg;base64,AAA',
    receivedAt: 1000,
  });
});

test('losing the feed keeps the last frame rather than blanking the tile', () => {
  const held = { uri: 'data:image/jpeg;base64,AAA', receivedAt: 1000 };
  assert.deepEqual(m.nextRetainedFrame(held, undefined, 5000), held);
});

test('a newer frame replaces the held one', () => {
  const held = { uri: 'data:image/jpeg;base64,AAA', receivedAt: 1000 };
  assert.deepEqual(m.nextRetainedFrame(held, 'data:image/jpeg;base64,BBB', 2000), {
    uri: 'data:image/jpeg;base64,BBB',
    receivedAt: 2000,
  });
});

test('an unchanged frame does not reset its age, so staleness stays honest', () => {
  const held = { uri: 'data:image/jpeg;base64,AAA', receivedAt: 1000 };
  assert.equal(m.nextRetainedFrame(held, 'data:image/jpeg;base64,AAA', 9000), held);
});

test('a held frame goes stale once it is old enough', () => {
  const held = { uri: 'data:image/jpeg;base64,AAA', receivedAt: 1000 };
  assert.equal(m.retainedFrameIsStale(held, 1000 + m.RETAINED_FRAME_STALE_AFTER_MS - 1), false);
  assert.equal(m.retainedFrameIsStale(held, 1000 + m.RETAINED_FRAME_STALE_AFTER_MS + 1), true);
});

test('no frame at all is not stale, it is simply absent', () => {
  assert.equal(m.retainedFrameIsStale(null, 10_000), false);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/useRetainedFrame.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/live/useRetainedFrame.ts
import { useEffect, useRef, useState } from 'react';

export type RetainedFrame = { uri: string; receivedAt: number } | null;

export const RETAINED_FRAME_STALE_AFTER_MS = 30_000;

export function nextRetainedFrame(
  current: RetainedFrame,
  incomingUri: string | undefined,
  now: number,
): RetainedFrame {
  // Losing the feed must not blank the tile. A real past picture, labelled as old,
  // tells the user more than an empty rectangle.
  if (!incomingUri) return current;
  // An identical frame keeps its original arrival time so its age stays truthful.
  if (current && current.uri === incomingUri) return current;
  return { uri: incomingUri, receivedAt: now };
}

export function retainedFrameIsStale(frame: RetainedFrame, now: number): boolean {
  if (!frame) return false;
  return now - frame.receivedAt > RETAINED_FRAME_STALE_AFTER_MS;
}

export function useRetainedFrame(incomingUri: string | undefined): RetainedFrame {
  const [frame, setFrame] = useState<RetainedFrame>(null);
  const frameRef = useRef<RetainedFrame>(null);
  frameRef.current = frame;

  useEffect(() => {
    const next = nextRetainedFrame(frameRef.current, incomingUri, Date.now());
    if (next !== frameRef.current) setFrame(next);
  }, [incomingUri]);

  return frame;
}
```

- [ ] **Step 4: Use it in the tile**

  In `CameraPreviewCard.tsx`, hold the frame and prefer it when the feed drops:

```tsx
const retained = useRetainedFrame(preview.imageUri);
const shownUri = preview.imageUri ?? retained?.uri;
const showingOldFrame = !preview.imageUri && Boolean(retained);
```

  Render `shownUri` in place of `preview.imageUri`. When `showingOldFrame` is true, add a
  `FreshnessLabel` whose `observedAt` comes from `new Date(retained.receivedAt).toISOString()`, so an
  old picture is never passed off as current. The status pill still reports the real feed state, so
  the tile says both "Camera unavailable" and when the picture was taken.

  Pass `shownUri` to `onPress` instead of `preview.imageUri`, so fullscreen still receives a poster
  even when the tile's socket has already dropped.

- [ ] **Step 5: Add render coverage**

```tsx
// append to apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx
  it('keeps showing the last picture when the feed drops, labelled as old', () => {
    const view = wrap(<CameraPreviewCard {...props} />);
    expect(view.queryByLabelText('No picture available from Main Gate')).toBeNull();

    useNativeSdPreview.mockReturnValue({ status: 'unavailable' });
    view.rerender(
      <ThemeProvider scheme="dark">
        <CameraPreviewCard {...props} />
      </ThemeProvider>,
    );

    // The camera is reported as failed, but the last real picture is still shown
    // rather than a blank tile.
    expect(view.getByText('Camera unavailable')).toBeTruthy();
    expect(view.queryByLabelText('No picture available from Main Gate')).toBeNull();
  });
```

- [ ] **Step 6: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/useRetainedFrame.contract.test.mjs && pnpm run test:render -- tests/render/v2/camera-preview-card.render.test.tsx`
  Expected: PASS — six contract tests and nine render tests.

- [ ] **Step 7: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/ apps/mobile/package.json
git commit -m "feat(mobile): keep the last camera picture when a preview drops"
```

---

## Follow-on plans

- Alerts group: list, detail, evidence viewer, filter sheet, action sheet.
- Insights and More groups, including the people-watchlist match feed and vehicle activity.
- Responsive, accessibility and release readiness.
