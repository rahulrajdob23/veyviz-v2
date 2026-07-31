# Veyviz Mobile v2 — Live Group Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 Live tab — grid, fullscreen live, and camera detail — so a camera streams only
while it is genuinely being watched, tiles paint immediately, and no server transcode is paid for a
camera nobody is looking at.

**Architecture:** the Live tab is a **collapsed place tree**, not a camera wall. Site → floor → zone,
each level independently expandable, and previews appear only inside a zone the owner has opened.
Tiles then render the existing MJPEG-over-WebSocket substream preview, gated on tile visibility,
screen focus and app foreground. A real WHEP/WebRTC session opens only in fullscreen and only for one
camera at a time. This is the dual-stream pattern the CCTV industry uses: substream for multi-view,
main session for single view — and the tree makes it cheaper still, because a collapsed site opens
zero sockets.

**Tech Stack:** React Native 0.81.5, Expo 54, `react-native-webrtc` 124.0.7, React Navigation 7.
Tests: `node --test` contract tests plus `jest-expo` render tests.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Design source of truth:** `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` lines 317–378 (Live
tab), 713–731 (fullscreen), 817–865 (camera detail), plus
`docs/design/mobile-v2/screenshots/live-tree.png`. This plan was originally written from an
extracted list of copy strings, not from the markup. Where the two disagree, **the markup wins**.
**Depends on:** the foundation plan and the shell/home plan. Do not start until both are complete.

---

## Status — corrected 2026-07-27

Tasks 1–7 have code on disk that typechecks. **Task 8 is not built, and until it is, none of this
tab is reachable by a user** — `navigation/tabs/LiveTab.tsx:12-14` still returns
`<TabPlaceholder name="Live" />` and no `LiveNavigator.tsx` exists. Every render test in this plan
mounts screens directly, so all of them pass while the tab ships empty.

| Task                   | State                                 | What is actually on disk                                                                                                                                                    |
| ---------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Codec probe          | **Done**                              | `live/codecCapability.ts` + `.contract.test.mjs`                                                                                                                            |
| 2 Preview policy       | **Done**                              | `live/previewPolicy.ts` + `.contract.test.mjs`                                                                                                                              |
| 3 Live projection      | **Done, but flat**                    | `live/liveProjection.ts` — one level of zone grouping, not the design's site→floor→zone tree                                                                                |
| 4 CameraPreviewCard    | **Half done**                         | `live/components/CameraPreviewCard.tsx` is presentational only. It does not call `useNativeSdPreview` and takes no `requestTicket`/`apiBaseUrl`. No tile has ever streamed. |
| 5 Live grid screen     | **Half done**                         | `live/LiveGridScreen.tsx` renders a `ScrollView`, not the `FlatList` this plan requires; no viewability, no streaming, no filter sheet, no tree                             |
| 6 Fullscreen live      | **Screen done, session hook missing** | `live/FullscreenLiveScreen.tsx` exists; `live/useWhepSession.ts` does not. Nothing opens a WHEP peer.                                                                       |
| 7 Camera detail        | **Done, differently**                 | `live/CameraDetailScreen.tsx` + `useCameraDetail.ts` + `cameraDetailProjection.ts` — a self-fetching screen, not the props-only screen this plan describes                  |
| 8 Navigator and wiring | **Not started — this is the blocker** | no `LiveNavigator.tsx`, no `useLiveCameras.ts`                                                                                                                              |
| 9 Device verification  | **Not started**                       | nothing has streamed on a device                                                                                                                                            |
| 10 Retained frame      | **Not started**                       | no `useRetainedFrame.ts`                                                                                                                                                    |

Three things this plan asserted that are no longer true and have been corrected in place:

1. The bottom tab bar question is **settled and built**: Home, Live, Alerts, Plates, More
   (`navigation/routes.ts:38-44`, `navigation/AppTabs.tsx:22-28`). There is no Insights tab and
   never was. Insights is a top-bar button on this very screen that opens an app-wide overlay
   (`insights/InsightsOverlay.tsx`) — see Task 5.
2. `state/records.ts`, `state/nameResolution.ts` and `state/cameraHealth.ts` were never created by
   the foundation. Task 3's readers live at `live/records.ts` instead, and that file's own header
   says so. Every "from `../state/records`" import in this plan means `./records`.
3. Task 7's screen no longer takes a `camera` prop. It takes `cameraId` and fetches.

## Streaming policy — the decisions this plan implements

| Requirement                       | How it is met                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Stream only while actively viewed | Grid tiles bind `active` to streamable ∧ visible ∧ focused ∧ foregrounded, where visible comes from the `FlatList`'s own viewability reporting. Fullscreen opens exactly one WHEP peer and releases it whenever the screen loses focus — including when Camera detail is pushed on top of it — not only on unmount. |
| Immediate playback                | A tile shows a JPEG frame within one WebSocket round trip. Fullscreen shows the tile's last JPEG frame as a poster immediately and swaps to WebRTC on first frame.                                                                                                                                                  |
| No HD                             | The gateway accepts `quality: 'auto'                                                                                                                                                                                                                                                                                | 'sd'`only; HD cannot be requested. Never send`'hd'`. |
| H.265 handling                    | Measured, not assumed — Task 1, using the same offer-inspection probe the web app uses.                                                                                                                                                                                                                             |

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
- **Never pass an inline arrow as `requestTicket`.** `useNativeSdPreview.ts:164` lists
  `input.requestTicket` in its effect dependencies. A new function identity every render means:
  effect reruns → socket closes → a fresh preview ticket is POSTed → `setState` → re-render →
  forever. Six tiles turn that into a sustained ticket-request storm from every device on the
  tenant. The callback must be `useCallback`-stable, keyed on `camera.cameraId` and `camera.agentId`
  and nothing else.
- Never call `readBoolean(row, 'online')`, and never read `row.siteName` or `row.zoneName`. Read the
  row's own `name` and `zoneLabel` — both do arrive — then `readCameraHealth`, `resolveCameraName`
  and `resolveLocation`.
- Every `pool.start(...)` needs a `.catch`. It is `async`, and `requestStreamToken` calls
  `requireIdentifier` which **throws** synchronously on a blank id — an uncaught rejection leaves
  the screen on "connecting" with no error and no retry.
- A `sessionState` or `PreviewFeedStatus` value the UI does not recognise must never fall through to
  a failure branch. `useNativeSdPreview` starts at `'idle'`, so a default-to-danger mapping paints
  every tile red on its first frame.

## Interfaces consumed from existing runtime

> **Correction:** the last four rows name `src/redesign-v2/state/nameResolution` and
> `src/redesign-v2/state/cameraHealth`. **Neither file exists** — the foundation never created them
> (`state/` holds only `capability`, `resourceState`, `useResource`, `freshness`,
> `accessResolution` and the three contexts). Task 3 built them at
> `src/redesign-v2/live/records.ts` instead, and that file's own header explains why. Read every
> `../state/records`, `../state/nameResolution` and `../state/cameraHealth` in this document as
> `./records`.

| Symbol                       | Module                                                  | Shape                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useNativeSdPreview`         | `src/native/hooks/useNativeSdPreview`                   | `({ active, agentId?, apiBaseUrl?, cameraId, requestTicket? }) => { imageUri?: string; status: 'idle' \| 'connecting' \| 'live' \| 'stale' \| 'unavailable'; lastFrameAt?: number }` — **five** status members, initial state `{ status: 'idle' }` (`useNativeSdPreview.ts:7`, `:31`)         |
| `NativeLiveGridPlaybackPool` | `src/native/media/nativeLiveGridPlaybackPool`           | `.start(camera, onRemoteStreamUrl) => Promise<MobileApiResult<{ cameraId, status: 'connected' }>>`, `.stop(camera)`, `.stopAll()`. `camera` is `{ resourceId: string; cameraId: string; agentId?: string }` and **all three must be non-empty** or `gridKey` returns `undefined` (`:154-160`) |
| `NativeLiveVideoSurface`     | `src/native/media/NativeLiveVideoSurface`               | `streamUrl: string` and `onClose: () => void` are required; `cameraLabel?`, `locationLabel?`, `sessionState?`, `onMore?`, `onTeardown?` are optional (`NativeLiveVideoSurface.tsx:22-38`)                                                                                                     |
| `requestSdPreviewTicket`     | `VeyvizApiPorts`                                        | `(session, { agentId, cameraId }) => MobileApiResult<{ ticket: string; expiresInMs: number }>` — **throws synchronously** via `requireIdentifier` when either id is blank (`veyvizPorts.ts:661-669`)                                                                                          |
| `requestStreamToken`         | `VeyvizApiPorts` (called by the pool)                   | requires `resourceId`, `agentId` and `cameraId`, each through `requireIdentifier`, which **throws** on a blank value (`veyvizPorts.ts:635-643`)                                                                                                                                               |
| `getLiveGroups`              | `VeyvizApiPorts`                                        | `(session, query?) => MobileApiResult<CanonicalCamera[]>` — bare array in `data`                                                                                                                                                                                                              |
| `getCameraDetail`            | `VeyvizApiPorts`                                        | `(session, cameraId) => MobileApiResult<CanonicalCamera>`                                                                                                                                                                                                                                     |
| `resolveCameraName`          | `src/redesign-v2/state/nameResolution` (foundation R1)  | `(maps: NameMaps, cameraId: string \| null) => string \| null`                                                                                                                                                                                                                                |
| `resolveLocation`            | `src/redesign-v2/state/nameResolution` (foundation R1)  | `(maps: NameMaps, row: unknown) => string` — joins the resolvable levels with `·`, omits what it cannot name, never substitutes an id                                                                                                                                                         |
| `NameMaps`                   | `src/redesign-v2/state/nameResolution` (foundation R1)  | `{ camera: ReadonlyMap<string, string>; site: ReadonlyMap<string, string>; zone: ReadonlyMap<string, string> }`, supplied by `useServices().names`                                                                                                                                            |
| `readCameraHealth`           | `src/redesign-v2/state/cameraHealth` (foundation R2)    | `(row: unknown) => 'online' \| 'offline' \| 'degraded' \| null` — reads the **string** `status` only. `degraded` is a **known fault**, never "unknown"; only a missing or unreadable status is `null`. `readCameraOnline` and `isCameraOnline` do not exist                                   |
| `useServices`                | `src/redesign-v2/state/ServicesContext` (foundation R6) | `() => { api, session, sessions, livePool, names, sites, onOpenAccount, … }`                                                                                                                                                                                                                  |

## Payload ground truth this plan is built on

Taken from `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md` and verified in
source. A live-camera row from `GET /api/mobile/v1/live/cameras` is built at
`services/api-gateway/src/api/mobile/mobile-live.service.ts:92-111` and carries exactly `id`,
`cameraId`, `agentId`, `name`, `siteId`, `floorId`, `zoneId`, `zoneLabel`, `status`, `fps`,
`alertCount` and `lnprEnabled`. Nothing else. The subset every fixture in this plan starts from
(compare `apps/mobile/src/services/veyvizPorts.contract.test.mjs:187-198`):

```json
{
  "id": "camera-1",
  "cameraId": "cam-01",
  "agentId": "agent-1",
  "name": "Main Gate",
  "siteId": "site-1",
  "status": "online"
}
```

- **Cameras DO carry `name`.** Read it first. The live endpoint defaults it to `cameraId`
  (`mobile-live.service.ts:97`), so reject a name equal to the row's own `cameraId` or `id`, then
  fall back to the name maps, then to `'Unnamed camera'`. Never render an identifier as a label.
- **There is no boolean `online`.** Health is the string `status`, a closed three-member enum
  (`contracts.ts:303`); use `readCameraHealth`. `degraded` is a known fault, not "unknown".
- **There is no `siteName`, and the zone label key is `zoneLabel`, not `zoneName`.** Read
  `zoneLabel` first, then fall back to resolving `zoneId` through the zone map. Resolve the rest of
  the chain with `resolveLocation` and omit any level that cannot be named.
- **There is no timestamp of any kind** — no `lastSeenAt`, no `lastHeartbeatAt`, no `updatedAt`. A
  freshness label fed from this payload reads "unknown" for every camera in every tenant, so this
  plan renders none. `getCameraDetail` does carry `updatedAt` (`contracts.ts:304`) if one is ever
  wanted, at the cost of a second fetch.
- **There is no `resourceId`.** v1's production reader passes the row's `id` as the pool's
  `resourceId` (`NativeApp.tsx:633`), so v2 does the same and treats `id` as the resource identity.
- **`agentId` is mandatory for playback.** `gridKey` returns `undefined` without it
  (`nativeLiveGridPlaybackPool.ts:154-160`), and `requestSdPreviewTicket` throws on a blank one. A
  camera with no `agentId` is not streamable by this client, and the UI must say so as a client-side
  limitation rather than blaming the camera.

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
    useWhepSession.ts                   the one place a WHEP peer is opened
    useRetainedFrame.ts                 keeps the last real frame when a feed drops
```

---

## ⚠ Tab registration — authoritative, overrides anything later in this file

Four incompatible tab-registration designs existed across the plan set. **This is the one that gets
built** (foundation revision R6 Step 2). Any instruction later in this document that says otherwise —
editing `RedesignV2App.tsx`, adding an entry to a `screens` map, or creating a `liveTab.ts`
re-export — is **void**.

R6 Step 2 creates five placeholder entry files. `AppTabs.tsx` statically imports all five and is
never edited again. To mount this tab, **replace the body of one file you alone own**:

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/LiveTab.tsx
export { default } from '../../live/LiveNavigator';
```

Requirements:

- `LiveNavigator` must be a **default export** and take **no props** — it reads `useServices()`.
- The file is `.tsx`, capitalised exactly `LiveTab.tsx`. On Windows a `liveTab.ts` resolves
  differently from `LiveTab.tsx` and is silently ignored by Metro: no error, no tab, green tests.
- Add `Modify: apps/mobile/src/redesign-v2/navigation/tabs/LiveTab.tsx` to that task's Files block.
- **Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written once, in R6, and are
  off-limits to every feature plan. Three plans previously edited `RedesignV2App.tsx` while asserting
  in the same paragraph that they did not — that is the exact five-way collision R6 exists to remove.

Why this matters more than it looks: navigator render tests mount navigators directly and never go
through `AppTabs`, so a tab that was never wired still passes every test in this plan. The failure is
silent — the app ships with a placeholder where this tab should be.

---

## Task 1: Device codec capability probe — **DONE**

`live/codecCapability.ts` and `live/codecCapability.contract.test.mjs` are on disk. Still unproven on
a real device, because nothing has streamed yet (Task 9).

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
  // Exact strings, not /available/, because that pattern also matches "not available", so
  // supported and unsupported readouts would both satisfy it.
  assert.equal(describeH265Support(true), 'H.265 is available on this device for live video.');
  assert.equal(
    describeH265Support(false),
    'H.265 is not available on this device for live video, so H.265 cameras are converted first.',
  );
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

  This measurement needs a mounted app, so it is taken during Task 9 device verification, once
  Task 8 has mounted the tab. **Do not put the probe in `RedesignV2App.tsx`** — foundation
  revision R6 owns that file and no feature plan edits it. Add the temporary probe to
  `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx`, which this plan owns:

```ts
// Temporary. Delete once the verdict is recorded in the README.
useEffect(() => {
  if (!__DEV__) return;
  const { RTCPeerConnection } = require('react-native-webrtc');
  void probeH265Offer(() => new RTCPeerConnection()).then((offersH265) => {
    console.log('[veyviz] h265 offered by this device:', offersH265);
  });
}, []);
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

- [ ] **Step 6: Commit**

  No `package.json` edit: foundation R0 Step 3 made contract tests glob-discovered, so nothing is
  registered by hand.

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/src/redesign-v2/README.md
git commit -m "feat(mobile): probe whether this device offers H.265 for live video"
```

---

## Task 2: Preview policy — **DONE, with two string corrections outstanding**

Decides when a tile is allowed to stream. Pure, so every combination is provable without a device.

> `live/previewPolicy.ts` and its contract test are on disk. Two user-facing strings still need
> deciding before this reaches anyone: `Reconnecting` must become `Recovering` (DESIGN_SYSTEM line
> 61), and `Live view not available` is a state the design system does not name. See Tasks 4 and 6.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/previewPolicy.ts`
- Test: `apps/mobile/src/redesign-v2/live/previewPolicy.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type PreviewReason =
  | 'streaming'
  | 'offscreen'
  | 'screen-inactive'
  | 'app-background'
  | 'not-permitted'
  | 'no-agent';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

// The full status union of useNativeSdPreview (useNativeSdPreview.ts:7). Five members,
// not three, and the hook starts at 'idle' (:31).
export type PreviewFeedStatus = 'idle' | 'connecting' | 'live' | 'stale' | 'unavailable';

export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
  streamable: boolean;
}): PreviewDecision;

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string };
```

`streamable` is `false` for a camera the client cannot open a socket for at all — in practice one
with no `agentId`, since `requestSdPreviewTicket` throws on a blank agent id and the playback pool's
`gridKey` returns `undefined` without one. That is a client-side gap, not a camera fault, so it gets
its own reason and its own wording.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/previewPolicy.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { decidePreview, previewStatusLabel } = loadServiceModule(
  '../redesign-v2/live/previewPolicy.ts',
);

const watching = {
  visible: true,
  screenFocused: true,
  appActive: true,
  liveEnabled: true,
  streamable: true,
};

test('a tile streams only while it is genuinely being watched', () => {
  assert.deepEqual(decidePreview(watching), { active: true, reason: 'streaming' });
});

test('every way of not watching stops the stream', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).active, false);
  assert.equal(decidePreview({ ...watching, screenFocused: false }).active, false);
  assert.equal(decidePreview({ ...watching, appActive: false }).active, false);
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).active, false);
  assert.equal(decidePreview({ ...watching, streamable: false }).active, false);
});

test('the reason distinguishes offscreen from backgrounded, so the label can be honest', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).reason, 'offscreen');
  assert.equal(decidePreview({ ...watching, screenFocused: false }).reason, 'screen-inactive');
  assert.equal(decidePreview({ ...watching, appActive: false }).reason, 'app-background');
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).reason, 'not-permitted');
  assert.equal(decidePreview({ ...watching, streamable: false }).reason, 'no-agent');
});

test('a stopped preview reads as paused and never as offline', () => {
  const label = previewStatusLabel({ active: false, reason: 'offscreen' }, 'unavailable');
  assert.equal(label.label, 'Live view paused');
  assert.notEqual(label.tone, 'danger');
});

test('a camera this client cannot stream says so, and does not blame the camera', () => {
  const label = previewStatusLabel({ active: false, reason: 'no-agent' }, 'idle');
  assert.equal(label.label, 'Live view not available');
  assert.notEqual(label.tone, 'danger');
  assert.notEqual(label.label, 'Live view paused');
});

test('a genuinely failed camera reads as unavailable', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'unavailable');
  assert.equal(label.label, 'Camera unavailable');
  assert.equal(label.tone, 'danger');
});

test('the two states the hook actually starts in read as connecting, not as failure', () => {
  // useNativeSdPreview.ts:31 initialises to { status: 'idle' }. A mapping that treats
  // anything it does not recognise as failure paints every tile red on first frame.
  for (const status of ['idle', 'connecting']) {
    const label = previewStatusLabel({ active: true, reason: 'streaming' }, status);
    assert.equal(label.label, 'Connecting', status);
    assert.notEqual(label.tone, 'danger', status);
  }
});

test('a running preview that has lost its frames reads as reconnecting', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'stale');
  assert.equal(label.label, 'Reconnecting');
  assert.equal(label.tone, 'warning');
});

test('a healthy running preview reads as live', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'live');
  assert.equal(label.label, 'Live');
  assert.equal(label.tone, 'healthy');
});

test('every member of the real status union has a label, so none can fall through', () => {
  // The union is five members (useNativeSdPreview.ts:7), not three.
  for (const status of ['idle', 'connecting', 'live', 'stale', 'unavailable']) {
    const label = previewStatusLabel({ active: true, reason: 'streaming' }, status);
    assert.ok(label.label.length > 0, status);
  }
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/previewPolicy.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/live/previewPolicy.ts
export type PreviewReason =
  | 'streaming'
  | 'offscreen'
  | 'screen-inactive'
  | 'app-background'
  | 'not-permitted'
  | 'no-agent';

export type PreviewDecision = { active: boolean; reason: PreviewReason };

// The complete status union of useNativeSdPreview (useNativeSdPreview.ts:7). It is five
// members and it starts at 'idle' (:31) - treating an unrecognised member as failure
// would paint every tile red before the first frame ever arrives.
export type PreviewFeedStatus = 'idle' | 'connecting' | 'live' | 'stale' | 'unavailable';

// A tile streams only while all five conditions hold. Anything else stops the socket,
// which is what keeps unwatched cameras from costing bandwidth and server work.
export function decidePreview(input: {
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  liveEnabled: boolean;
  streamable: boolean;
}): PreviewDecision {
  if (!input.liveEnabled) return { active: false, reason: 'not-permitted' };
  // A camera with no agent id cannot be streamed by this client at all: the preview
  // ticket call throws on a blank agent id and the playback pool cannot key a session.
  // Attempting it anyway is how a client-side gap gets shown as a camera fault.
  if (!input.streamable) return { active: false, reason: 'no-agent' };
  if (!input.appActive) return { active: false, reason: 'app-background' };
  if (!input.screenFocused) return { active: false, reason: 'screen-inactive' };
  if (!input.visible) return { active: false, reason: 'offscreen' };
  return { active: true, reason: 'streaming' };
}

export function previewStatusLabel(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
): { label: string; tone: 'healthy' | 'warning' | 'danger' | 'neutral'; icon: string } {
  // Not a pause we chose - this camera is missing the agent id the transport needs.
  // Say that, rather than implying the user can fix it by scrolling back.
  if (decision.reason === 'no-agent') {
    return { label: 'Live view not available', tone: 'neutral', icon: 'videocam-off' };
  }
  // A preview we chose to stop is paused. Calling it offline would blame the camera
  // for a decision the application made.
  if (!decision.active) {
    return { label: 'Live view paused', tone: 'neutral', icon: 'pause-circle-outline' };
  }
  if (feedStatus === 'live') return { label: 'Live', tone: 'healthy', icon: 'fiber-manual-record' };
  // 'idle' and 'connecting' are the states the hook occupies before its first frame.
  // They are progress, not failure, and are matched explicitly so that no future
  // member of the union can silently fall through to the danger branch.
  if (feedStatus === 'idle' || feedStatus === 'connecting') {
    return { label: 'Connecting', tone: 'neutral', icon: 'hourglass-empty' };
  }
  if (feedStatus === 'stale') return { label: 'Reconnecting', tone: 'warning', icon: 'sync' };
  return { label: 'Camera unavailable', tone: 'danger', icon: 'videocam-off' };
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/previewPolicy.contract.test.mjs`
  Expected: PASS — ten tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/
git commit -m "feat(mobile): stream live previews only while genuinely watched"
```

---

## Task 3: Live camera projection — **BUILT, but the wrong shape**

Turns the real `live/cameras` payload into something a tile can render. The row carries `name`,
`zoneLabel` and a three-state string `status`, and it carries no boolean `online`, no `siteName`,
no `resourceId` and no timestamp — so those four are derived or omitted rather than read.

> **Correction — the design is a tree, not a grouped list.**
> `liveProjection.ts:88-102` (`groupLiveCameras`) produces a single level of zone grouping with an
> `Other cameras` catch-all, always expanded. The design (markup 317–378, screenshot
> `live-tree.png`) is **site → floor → zone → cameras**, all three levels collapsed by default,
> with a per-site verdict line. The prototype computes a flat six-tile grid at line 1189 and
> **never renders it** — the flat wall is the design's _rejected_ option.
>
> Why the tree, not the grid: an owner with 210 cameras cannot scan 210 tiles. The screen's job is
> to answer "which of my places can I not see?" before it shows any video at all. Three site cards
> and their counts answer that; a wall of tiles does not. Video costs a socket per tile, so the
> collapsed default is also the cheap default.
>
> `LiveCamera` must therefore gain the middle level:
>
> - `floor: string | null` — `floorId` **does arrive** on the live row
>   (`mobile-live.service.ts:99`, defaulted from `camera.floorId || camera.floorLabel`). There is
>   no floors endpoint anywhere in api-gateway, so it can only be resolved to a human floor name if
>   the row's own value already is one. When it is not, the floor level collapses out of the tree —
>   never render the id. See **Missing contracts**.
> - The group model becomes `LiveSite { key, name, cameraCount, offlineCount, floors[] }`,
>   `LiveFloor { key, name, zoneCount, zones[] }`, `LiveZone { key, name, cameraCount, cameras[] }`.
> - **`offlineCount` counts only `health === 'offline'`.** The prototype is explicit at line 1210
>   (`if(k==='down')sOff++`): `Recovering` and `Paused` are not failures. `countOnline` in
>   `LiveGridScreen.tsx:46-51` currently treats `degraded` as not-online, which paints a recovering
>   site red — that is the verdict line crying wolf, and it is the one thing on this screen an owner
>   will act on.
> - The verdict line has **two phrasings, not one template**: `5 cameras · 1 offline` in
>   `--danger`, or `3 cameras · all online` in `--text2`. A single template renders
>   `5 cameras · 0 offline`, which is true and reads like a warning. Prototype line 1214.
> - Floor rows read `2 zones`; zone rows read `2 cams` (abbreviated deliberately — 11px). Do not
>   normalise the two registers.
> - **Do singularise, though.** The prototype is `zl.length+' zones'` and `cams.length+' cams'` with
>   no plural handling, and `live-tree.png` ships the result: `Level 1 … 1 zones`, and a one-camera
>   zone would read `1 cams`. That is a prototype defect, not a design decision. Emit `1 zone` /
>   `1 camera`. The site verdict line has the same hazard — `1 cameras · 1 offline`.
> - **The screenshot is behind the markup.** `live-tree.png` shows only search + filter in the
>   toolbar; markup line 322 adds the Insights button between them. Build the markup's three
>   controls. Where screenshot and markup disagree, the markup is newer.
> - The `Other cameras` catch-all (`liveProjection.ts:21`) has no design equivalent. A camera with
>   no resolvable site is still a camera the owner owns; decide where it goes rather than inventing
>   a bucket name — see **Open decisions**.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/liveProjection.ts`
- Test: `apps/mobile/src/redesign-v2/live/liveProjection.contract.test.mjs`

**Interfaces:**

- Consumes: `readString` from `../state/records`; `readCameraHealth` and the `CameraHealth` type from
  `../state/cameraHealth` (`(row: unknown) => 'online' | 'offline' | 'degraded' | null`);
  `resolveCameraName`, `resolveLocation` and the `NameMaps`
  type from `../state/nameResolution`
  (`(maps: NameMaps, cameraId: string | null) => string | null` and
  `(maps: NameMaps, row: unknown) => string`).
- Produces:

```ts
export type LiveCamera = {
  id: string; // the row's own id; also what the playback pool takes as resourceId
  cameraId: string; // the transport camera id
  resourceId: string; // always row.id. The payload has no resourceId, and cameraId is wrong
  agentId: string | null; // null means this client cannot stream the camera at all
  // NOTE (verification 2026-07-27): on THIS endpoint `streamable` is always true.
  // mobile-live.service.ts:87-90 is `if (!id || !cameraId || !agentId) return []` — a
  // camera with no agentId is dropped by the gateway and never reaches the app. Keep the
  // flag (getCameraDetail rows have no such guard), but do not design a Live-tab state
  // around it, and do not count `Live view not available` as a state this screen shows.
  streamable: boolean; // agentId is present, so a socket and a peer can actually be opened
  name: string; // the row's name, else a resolved name, else a generic label
  location: string; // resolved chain, '' when nothing resolves
  site: string | null; // resolved site name; null when siteId resolves to nothing
  floor: string | null; // resolved floor name; null when floorId is only an id — see below
  zone: string | null; // row zoneLabel, else the resolved zone name
  health: CameraHealth | null; // 'online' | 'offline' | 'degraded'; null only when status is absent
};

// The tree, not a flat group list. Three levels, each independently expandable,
// all collapsed by default (prototype `exp = s.expanded || {}`, line 1205).
export type LiveZone = { key: string; name: string; cameraCount: number; cameras: LiveCamera[] };
export type LiveFloor = { key: string; name: string; zoneCount: number; zones: LiveZone[] };
export type LiveSite = {
  key: string;
  name: string;
  cameraCount: number;
  offlineCount: number; // ONLY health === 'offline'. Recovering and Paused are not failures.
  floors: LiveFloor[];
};

export function projectLiveCameras(rows: unknown[], maps: NameMaps): LiveCamera[];
export function buildLiveTree(cameras: readonly LiveCamera[]): LiveSite[];
export function filterLiveCameras(cameras: readonly LiveCamera[], search: string): LiveCamera[];
```

**Why a camera is never dropped for having no name.** The row does carry `name`
(`mobile-live.service.ts:97`), but that field defaults to `cameraId`, so an unnamed camera arrives
with its own id sitting in the name field. Rejecting that fallback leaves the row nameless, and
`buildNameMaps` indexes nothing for a camera whose `getCameras` row is also unnamed. Dropping such
rows would empty the Live tab on any tenant whose cameras are unnamed. The spec forbids rendering an
identifier as a label, so the fallback is the generic string `'Unnamed camera'`, disambiguated by
the location line beneath it. The only reason to drop a row is a missing `cameraId`, which makes the
row unaddressable.

**`resourceId` is derived, not read.** The payload has no `resourceId`
(ground truth §3: `live/sessions` carries none either), so nothing reads one. v1's production reader
passes the row's `id` to the pool as `resourceId` (`NativeApp.tsx:633`), so v2 does the same.
Falling back to `cameraId` would send a camera id where the gateway expects a resource id.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/live/liveProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/live/liveProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/nameResolution.ts');

// The live-cameras row as mobile-live.service.ts:92-111 builds it: it DOES carry name,
// it carries zoneLabel (not zoneName), health is the string status, and there is no
// boolean online, no siteName, no resourceId and no timestamp of any kind.
// Every fixture below starts from this shape.
const LIVE_ROW = {
  id: 'camera-1',
  cameraId: 'cam-01',
  agentId: 'agent-1',
  name: 'Main Gate',
  siteId: 'site-1',
  status: 'online',
};

// The same row from a camera the operator never named: mobile-live.service.ts:97 sends
// `name: camera.name?.trim() || cameraId`, so the id arrives in the name field.
const UNNAMED_ROW = { ...LIVE_ROW, name: 'cam-01' };

// getCameras rows (veyvizPorts.contract.test.mjs:175-178) and listSites rows.
const maps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'cam-01', siteId: 'site-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

const noNames = buildNameMaps({ cameras: [], sites: [], zones: [] });

test('the real live-cameras row survives projection', () => {
  // This is the regression that emptied the Live tab: dropping a row whose name could
  // not be resolved took out every camera and the grid always read "No cameras here".
  const cameras = m.projectLiveCameras([LIVE_ROW], maps);
  assert.equal(cameras.length, 1);
  assert.equal(cameras[0].cameraId, 'cam-01');
  assert.equal(cameras[0].agentId, 'agent-1');
  assert.equal(cameras[0].streamable, true);
});

test('the name on the row is used directly, because the row carries one', () => {
  // The whole point of HIGH-7: implementing the old prose over this code discarded
  // every operator's camera name.
  const [camera] = m.projectLiveCameras([LIVE_ROW], noNames);
  assert.equal(camera.name, 'Main Gate');
});

test('a row whose name is really its id falls back to the name maps', () => {
  const [camera] = m.projectLiveCameras([UNNAMED_ROW], maps);
  assert.equal(camera.name, 'Main Gate');
});

test('a name that is really the id is rejected, not rendered', () => {
  const [camera] = m.projectLiveCameras([UNNAMED_ROW], noNames);
  assert.equal(camera.name, 'Unnamed camera');
  for (const id of ['camera-1', 'cam-01', 'agent-1', 'site-1']) {
    assert.equal(camera.name.includes(id), false, id);
  }
});

test('a row whose name equals its own id field is also rejected', () => {
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, name: 'camera-1' }], noNames);
  assert.equal(camera.name, 'Unnamed camera');
});

test('health is the three-state string status, and degraded is a fault, not unknown', () => {
  // contracts.ts:303 is z.enum(['online','offline','degraded']) and projection.ts:65-74
  // funnels every unrecognised value into 'degraded'. Collapsing it to a boolean is how
  // a genuinely degraded camera ends up rendered as "Status unknown".
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].health, 'online');
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, status: 'offline' }], maps)[0].health,
    'offline',
  );
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, status: 'degraded' }], maps)[0].health,
    'degraded',
  );
  // Only a missing status is unknown.
  const { status, ...withoutStatus } = LIVE_ROW;
  assert.equal(m.projectLiveCameras([{ ...withoutStatus, online: true }], maps)[0].health, null);
});

test('the location chain is resolved from ids and omits what it cannot name', () => {
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].location, 'HQ');
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-1' }], maps)[0].location,
    'HQ \u00B7 Entrance',
  );
  assert.equal(m.projectLiveCameras([LIVE_ROW], noNames)[0].location, '');
});

test('no identifier ever reaches a rendered field', () => {
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-nope' }], noNames);
  for (const field of [camera.name, camera.location, camera.zone ?? '']) {
    for (const id of ['camera-1', 'cam-01', 'agent-1', 'site-1', 'zone-nope']) {
      assert.equal(field.includes(id), false, `${field} / ${id}`);
    }
  }
});

test('resourceId comes from the row id, because the payload has none', () => {
  // NativeApp.tsx:633 passes camera.id to the pool as resourceId. Falling back to
  // cameraId would send a camera id where the gateway expects a resource id. There is
  // no resourceId key on the row, so none is read.
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].resourceId, 'camera-1');
});

test('a camera with no agent id is kept but marked unstreamable', () => {
  // gridKey returns undefined without an agentId (nativeLiveGridPlaybackPool.ts:154-160)
  // and requestSdPreviewTicket throws on a blank one. The camera still belongs in the
  // list; it simply cannot be played, and the tile must say so rather than fail silently.
  const { agentId, ...withoutAgent } = LIVE_ROW;
  const [camera] = m.projectLiveCameras([withoutAgent], maps);
  assert.equal(camera.agentId, null);
  assert.equal(camera.streamable, false);
});

test('a camera without a camera identifier is unaddressable and is dropped', () => {
  const { cameraId, ...withoutCameraId } = LIVE_ROW;
  assert.deepEqual(m.projectLiveCameras([{ ...withoutCameraId, id: undefined }], maps), []);
});

test('the zone name comes off the row, because the endpoint sends zoneLabel', () => {
  // mobile-live.service.ts:92-111 emits zoneLabel. Reading a non-existent zoneName
  // instead sent every camera into the "Other cameras" catch-all while the correct
  // zone name sat unread on the row.
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, zoneLabel: 'Entrance' }], noNames);
  assert.equal(camera.zone, 'Entrance');
  // The zone map is the fallback, not the first choice.
  assert.equal(m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-1' }], maps)[0].zone, 'Entrance');
});

test('cameras group under their resolved zone, not an identifier', () => {
  const zoned = buildNameMaps({
    cameras: [
      { cameraId: 'cam-01', name: 'Main Gate' },
      { cameraId: 'cam-02', name: 'Bay 1' },
      { cameraId: 'cam-03', name: 'Bay 2' },
    ],
    sites: [{ id: 'site-1', name: 'HQ' }],
    zones: [
      { id: 'zone-1', name: 'Entrance' },
      { id: 'zone-2', name: 'Loading' },
    ],
  });
  const groups = m.groupLiveCameras(
    m.projectLiveCameras(
      [
        { ...LIVE_ROW, cameraId: 'cam-01', zoneId: 'zone-1' },
        { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', zoneId: 'zone-2' },
        { ...LIVE_ROW, id: 'camera-3', cameraId: 'cam-03', zoneId: 'zone-2' },
      ],
      zoned,
    ),
  );
  assert.deepEqual(
    groups.map((g) => g.title),
    ['Entrance', 'Loading'],
  );
  assert.equal(groups[1].cameras.length, 2);
});

test('cameras with no resolvable zone fall into a named catch-all, never a blank heading', () => {
  const groups = m.groupLiveCameras(m.projectLiveCameras([LIVE_ROW], maps));
  assert.equal(groups[0].title, 'Other cameras');
});

test('search matches camera name and location, case-insensitively', () => {
  const searchable = buildNameMaps({
    cameras: [
      { cameraId: 'cam-01', name: 'Main Gate' },
      { cameraId: 'cam-02', name: 'Bay 1' },
    ],
    sites: [
      { id: 'site-1', name: 'HQ' },
      { id: 'site-2', name: 'Showroom' },
    ],
    zones: [],
  });
  const cameras = m.projectLiveCameras(
    [
      { ...LIVE_ROW, cameraId: 'cam-01' },
      { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', name: 'Bay 1', siteId: 'site-2' },
    ],
    searchable,
  );
  assert.deepEqual(
    m.filterLiveCameras(cameras, 'main').map((c) => c.cameraId),
    ['cam-01'],
  );
  assert.deepEqual(
    m.filterLiveCameras(cameras, 'SHOWROOM').map((c) => c.cameraId),
    ['cam-02'],
  );
  assert.equal(m.filterLiveCameras(cameras, '').length, 2);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/liveProjection.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

> **⚠ `groupLiveCameras` and `LiveGroup` in the sample below are SUPERSEDED, and so are the two
> tests above that exercise them** (`groups.map(g => g.title)` → `['Entrance','Loading']`, and the
> `'Other cameras'` catch-all test). They encode the flat single-level zone grouping — the design's
> rejected option. `projectLiveCameras`, `filterLiveCameras`, the name/id-rejection logic and the
> health reading are all still correct and should be taken as written. **Replace the grouping half
> with `buildLiveTree(cameras): LiveSite[]`** per the Produces block above: three nested levels,
> `offlineCount` counting only `health === 'offline'`, and the two-phrasing verdict line
> (`N cameras · M offline` in `--danger`, `N cameras · all online` in `--text2`). Import paths are
> `./records`, not `../state/*` — see the correction at the top of this task.

```ts
// apps/mobile/src/redesign-v2/live/liveProjection.ts
import { readCameraHealth, type CameraHealth } from '../state/cameraHealth';
import { resolveCameraName, resolveLocation, type NameMaps } from '../state/nameResolution';
import { readString } from '../state/records';

export type LiveCamera = {
  id: string;
  cameraId: string;
  resourceId: string;
  agentId: string | null;
  streamable: boolean;
  name: string;
  location: string;
  zone: string | null;
  // Three states plus absent. A boolean cannot hold 'degraded', and collapsing it is
  // how a genuinely degraded camera gets painted as "Status unknown".
  health: CameraHealth | null;
};

export type LiveGroup = { key: string; title: string; cameras: LiveCamera[] };

const UNGROUPED = 'Other cameras';

// The row DOES carry a name: mobile-live.service.ts:97 emits
// `name: camera.name?.trim() || cameraId`. Read it first, or every operator's camera
// name is thrown away.
//
// That `|| cameraId` fallback is the catch: an unnamed camera arrives with its id AS
// the name. Rendering it unchecked would put a raw identifier in a label, which the
// spec forbids twice. So read `name`, reject it when it is really an id, and only then
// fall back. The key is `name`: there is no displayName and no label on this row.
const UNNAMED = 'Unnamed camera';

// A name that equals the row's own identifier is the endpoint's fallback, not a name.
function readRowName(row: unknown, cameraId: string | null, id: string | null): string | null {
  const name = readString(row, 'name');
  if (!name) return null;
  return name === cameraId || name === id ? null : name;
}

export function projectLiveCameras(rows: unknown[], maps: NameMaps): LiveCamera[] {
  const cameras: LiveCamera[] = [];
  for (const row of rows) {
    const cameraId = readString(row, 'cameraId');
    const id = readString(row, 'id');
    const addressable = cameraId ?? id;
    // A row with no identifier at all cannot be addressed, streamed or keyed. That is
    // the only reason to drop one - a missing name never is.
    if (!addressable) continue;

    const agentId = readString(row, 'agentId');
    // Resolve against both identifier forms, because getCameras rows are indexed by
    // cameraId and by id and either may be the one that carries the name.
    // Prefer the name on the row itself; fall back to the lookup maps for rows whose
    // name was really the id; only then use the generic label.
    const name =
      readRowName(row, cameraId, id) ??
      resolveCameraName(maps, cameraId) ??
      resolveCameraName(maps, id) ??
      UNNAMED;
    // The endpoint's key is zoneLabel (mobile-live.service.ts:92-111). Reading a
    // zoneName that does not exist drops every camera into the catch-all group while
    // the correct zone name sits unread on the row.
    const zone =
      readString(row, 'zoneLabel') ?? maps.zone.get(readString(row, 'zoneId') ?? '') ?? null;

    cameras.push({
      id: id ?? addressable,
      cameraId: addressable,
      // The payload has no resourceId, so none is read. v1 passes the row's id
      // (NativeApp.tsx:633); cameraId is a different identifier and the gateway
      // rejects it here.
      resourceId: id ?? addressable,
      agentId,
      // No agent id means no preview socket and no WHEP peer - requestSdPreviewTicket
      // throws on a blank agent id and gridKey returns undefined without one.
      streamable: Boolean(agentId),
      name,
      location: resolveLocation(maps, row),
      zone,
      // The row carries no timestamp of any kind, so this projection emits none. A
      // freshness field here would be null for every camera in every tenant.
      health: readCameraHealth(row),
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

export function filterLiveCameras(cameras: readonly LiveCamera[], search: string): LiveCamera[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...cameras];
  return cameras.filter(
    (camera) =>
      camera.name.toLowerCase().includes(needle) || camera.location.toLowerCase().includes(needle),
  );
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/live/liveProjection.contract.test.mjs`
  Expected: PASS — fifteen tests.

  The test loads the real `nameResolution.ts` rather than a fake `NameMaps`, so the pair is
  exercised as it composes at runtime. A hand-written map would only prove the projection agrees
  with itself.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/
git commit -m "feat(mobile): project live cameras from the real payload shape"
```

---

## Task 4: CameraPreviewCard — **HALF BUILT: it renders, it has never streamed**

The tile. Streams the MJPEG substream only when the policy says it may.

> **Correction — what is on disk.** `live/components/CameraPreviewCard.tsx:37-45` takes
> `{ name, location, decision, feedStatus, imageUri, children, onPress }`. It does **not** import
> `useNativeSdPreview`, takes no `requestTicket` and no `apiBaseUrl`, and no caller passes it a
> frame. Every tile in the app today shows the truthful placeholder and nothing else. The
> `requestTicket` identity hazard described below is still unsolved because the call it protects
> has not been written yet — build it exactly as specified when the streaming half lands.
>
> **Against the markup (317–378), the tile is also missing three things:**
>
> 1. **The centre state glyph.** Design: `Paused` → play triangle, `Camera unavailable` → crossed-out
>    camera, `Recovering` → spinning ring, `Live` → nothing. This is the "why can't I see this, from
>    across the room" affordance; the pill alone is a 10px string. `c.overlay`, markup line 356.
> 2. **A per-state background.** Design gives every state its own gradient plus a scrim — the design
>    system's rule is literally "No blank black cards" (DESIGN_SYSTEM.md line 62).
> 3. **1:1 aspect and the bottom contrast gradient.** Design: square tile, radius 12, camera name in
>    bold 12px white over `transparent → rgba(0,0,0,.72)`.
>
> And one thing it has that the design does not: **the location line on the tile**. The markup shows
> the camera name only. Defensible under DESIGN_SYSTEM line 60 ("camera name + human location always
> present"), but it costs vertical space on a square tile and it is a departure — record it as a
> decision, not an accident.
>
> **`Live view not available`** (`previewPolicy.ts:43`) is a **seventh** user-facing state string —
> DESIGN_SYSTEM line 61 names six (`Live · Connecting · Live view paused · Recovering ·
Camera unavailable · Evidence is being prepared`) and the markup's `camVisual` (line 1119) names
> four (`Live · Recovering · Paused · Camera unavailable`). No design artefact authorises it.
> **And on the Live tab it is unreachable dead copy:** it fires only when `agentId` is missing, and
> `mobile-live.service.ts:87-90` drops agentless rows before they leave the gateway. Delete the
> branch from this screen's paths, or keep it only where an agentless row can genuinely arrive
> (camera detail). Do not build a tile state a user cannot reach.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx`
- Create: `apps/mobile/src/redesign-v2/live/components/index.ts`
- Test: `apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx`

**Interfaces:**

- Consumes: `useNativeSdPreview`
  (`({ active, agentId?, apiBaseUrl?, cameraId, requestTicket? }) => { imageUri?: string; status: 'idle' | 'connecting' | 'live' | 'stale' | 'unavailable'; lastFrameAt?: number }`),
  `decidePreview`, `previewStatusLabel`, `StatusPill`, `useTheme`, `LiveCamera`.
- Produces:
  - `CameraPreviewCard({ camera, visible, screenFocused, appActive, liveEnabled, requestTicket, apiBaseUrl, onPress })`
    where `requestTicket: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>`
    and `onPress: (camera: LiveCamera, lastFrameUri: string | undefined) => void` — the tile hands
    its most recent frame to the caller so fullscreen can use it as an instant poster.

**The one thing this component must get right.** `useNativeSdPreview.ts:164` lists
`input.requestTicket` in its effect dependency array. The obvious spelling —
`requestTicket={() => requestTicket(camera)}` — creates a new function on every render, so the
effect reruns, closes the socket, POSTs a new preview ticket, calls `setState`, re-renders, and does
it again. Six tiles produce a sustained ticket-request storm from every device running the app, and
no test that mocks the hook away can see it.

The fix belongs here rather than in every caller: the tile holds the latest props in a ref and hands
the hook a `useCallback` keyed only on `camera.cameraId` and `camera.agentId`. That keeps the
identity stable regardless of what the parent passes, so an inline arrow from `LiveGridScreen` or
`LiveNavigator` can no longer reintroduce the loop.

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

// A projected row, built from the real payload (mobile-live.service.ts:92-111) run
// through projectLiveCameras: the row carried a name and a zoneLabel, no boolean
// online, no siteName, no resourceId and no timestamp, so health is the string enum,
// location is a resolved chain and resourceId is the row id.
const camera = {
  id: 'camera-1',
  cameraId: 'cam-01',
  resourceId: 'camera-1',
  agentId: 'agent-1',
  streamable: true,
  name: 'Main Gate',
  location: 'HQ \u00B7 Entrance',
  zone: 'Entrance',
  health: 'online',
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
    expect(view.getByText('HQ \u00B7 Entrance')).toBeTruthy();
    for (const id of ['camera-1', 'cam-01', 'agent-1']) {
      expect(view.queryByText(id)).toBeNull();
    }
  });

  it('streams while watched', () => {
    wrap(<CameraPreviewCard {...props} />);
    expect(useNativeSdPreview).toHaveBeenCalledWith(expect.objectContaining({ active: true }));
  });

  it('hands the hook the same requestTicket function on every render', () => {
    // useNativeSdPreview.ts:164 has requestTicket in its effect deps. A fresh identity
    // per render means: effect reruns, socket closes, a new preview ticket is POSTed,
    // setState, re-render, forever. This assertion is the only thing standing between
    // the design and a ticket-request storm from every device on the tenant.
    const view = wrap(<CameraPreviewCard {...props} />);
    const first = useNativeSdPreview.mock.calls.at(-1)[0].requestTicket;

    view.rerender(
      <ThemeProvider scheme="dark">
        {/* A parent re-rendering with a brand new inline callback must not matter. */}
        <CameraPreviewCard {...props} requestTicket={jest.fn()} onPress={jest.fn()} />
      </ThemeProvider>,
    );
    const second = useNativeSdPreview.mock.calls.at(-1)[0].requestTicket;

    expect(useNativeSdPreview.mock.calls.length).toBeGreaterThan(1);
    expect(second).toBe(first);
  });

  it('calls through to the latest requestTicket prop despite the stable identity', () => {
    const view = wrap(<CameraPreviewCard {...props} />);
    const held = useNativeSdPreview.mock.calls.at(-1)[0].requestTicket;

    const latest = jest.fn().mockResolvedValue({ ok: true, data: {}, meta: {} });
    view.rerender(
      <ThemeProvider scheme="dark">
        <CameraPreviewCard {...props} requestTicket={latest} />
      </ThemeProvider>,
    );

    void held();
    expect(latest).toHaveBeenCalledWith(camera);
  });

  it('reads as connecting, not as failure, before the first frame arrives', () => {
    // The hook's initial state is { status: 'idle' } (useNativeSdPreview.ts:31).
    useNativeSdPreview.mockReturnValue({ status: 'idle' });
    const idle = wrap(<CameraPreviewCard {...props} />);
    expect(idle.getByText('Connecting')).toBeTruthy();
    expect(idle.queryByText('Camera unavailable')).toBeNull();

    useNativeSdPreview.mockReturnValue({ status: 'connecting' });
    const connecting = wrap(<CameraPreviewCard {...props} />);
    expect(connecting.getByText('Connecting')).toBeTruthy();
    expect(connecting.queryByText('Camera unavailable')).toBeNull();
  });

  it('never opens a socket for a camera with no agent id, and says why', () => {
    const view = wrap(
      <CameraPreviewCard {...props} camera={{ ...camera, agentId: null, streamable: false }} />,
    );
    expect(useNativeSdPreview).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(view.getByText('Live view not available')).toBeTruthy();
    expect(view.queryByText('Camera unavailable')).toBeNull();
    expect(view.queryByText('Live view paused')).toBeNull();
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
import React, { useCallback, useRef } from 'react';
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
  camera,
  visible,
  screenFocused,
  appActive,
  liveEnabled,
  apiBaseUrl,
  requestTicket,
  onPress,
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
  const decision = decidePreview({
    visible,
    screenFocused,
    appActive,
    liveEnabled,
    streamable: camera.streamable,
  });

  // useNativeSdPreview.ts:164 has requestTicket in its effect deps, so its identity has
  // to survive re-renders or the effect tears the socket down and requests a fresh
  // preview ticket on every single one. The latest props live in a ref so the callback
  // can stay pinned to the camera identity while still calling through to the current
  // prop - that way a caller passing an inline arrow cannot reintroduce the loop.
  const latest = useRef({ camera, requestTicket });
  latest.current = { camera, requestTicket };

  const requestPreviewTicket = useCallback(
    () => latest.current.requestTicket(latest.current.camera),
    // Deliberately keyed on the camera identity alone. Adding `requestTicket` here
    // would restore exactly the defect the ref exists to prevent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [camera.cameraId, camera.agentId],
  );

  // The socket opens and closes with `active`. An unwatched tile costs nothing, and a
  // camera with no agent id is never active, so the hook never reaches the ticket call
  // that would throw on a blank agent id.
  const preview = useNativeSdPreview({
    active: decision.active,
    agentId: camera.agentId ?? undefined,
    apiBaseUrl,
    cameraId: camera.cameraId,
    requestTicket: requestPreviewTicket,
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
        // radius.md === 12 (tokens.ts:12). The design's tile radius is 12, not lg's 16.
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      {/* 1:1, not 16:9 — the design's tile is square (markup line 351,
          `aspect-ratio:1/1`). A 16:9 tile in a 2-up grid is 100dp tall on a phone;
          the square is what makes the picture readable from across a room. */}
      <View style={{ aspectRatio: 1, backgroundColor: theme.color.surface2 }}>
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
            {/* The icon the status pill already chose, so the tile never contradicts itself. */}
            <MaterialIcons name={status.icon as never} size={28} color={theme.color.text3} />
          </View>
        )}

        {/* Contrast surface so the label never sits directly on busy video. */}
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            padding: theme.spacing.xs,
            backgroundColor: theme.color.scrim,
          }}
        >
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
        <Text
          numberOfLines={1}
          style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}
        >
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
  Expected: PASS — twelve tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 camera preview tile streaming only while watched"
```

---

## Task 5: Live grid screen — **HALF BUILT, and it is the wrong screen**

> **Correction — what is on disk, and what the design asks for instead.**
>
> `live/LiveGridScreen.tsx:59-77` is built with
> `{ state, search, onSearchChange, onOpenCamera, onOpenFilter, filterActive, onRetry,
onReauthenticate }` — not the signature written below. It renders a **`ScrollView`** (line 96),
> not the `FlatList` this task requires, so there is no viewability reporting and no tile ever
> streams. Column count is 2/3 (line 81); the design's `--lcols` is **2 on phone, 4 on tablet**
> (markup line 1148).
>
> Five things the design has that this screen does not:
>
> 1. **The tree** (Task 3's correction). Everything renders expanded, which is exactly the
>    scan-210-tiles problem the design exists to prevent.
> 2. **The Insights button in the top bar.** Markup line 322: a 42×42 bar-chart icon button with
>    `aria-label="Insights"`, sitting between the search field and the filter button, firing
>    `openAnalytics`. **This is where Insights lives in this product** — not a bottom tab. The
>    overlay it opens already exists at `insights/InsightsOverlay.tsx` and is already mounted
>    app-wide by `navigation/AppTabs.tsx:35`. **The button itself is already written too:**
>    `export function InsightsButton()` (`InsightsOverlay.tsx:31-34`) — `accessibilityLabel="Insights"`,
>    `icon="bar-chart"`, `onPress={open}` from `useInsightsOverlay()`. Import it; do not write a
>    second one and do not thread an `onOpenInsights` prop. It answers "how have these cameras
>    behaved over time, not just now?".
> 3. **The filter sheet.** `onOpenFilter` and `filterActive` are props **no caller supplies** — grep
>    finds no Live filter sheet anywhere. The design (markup 514–547) is a bottom sheet titled
>    `Filter`, subtitle `Narrow the view to a site, floor, or zone.`, three single-choice chip
>    groups labelled `SITE` / `FLOOR` / `ZONE` defaulting to `All sites` / `All floors` /
>    `All zones`, a `Clear all` text button top-right, and a `Clear` + `Apply filters` footer.
> 4. **The filter-active dot.** An 8px `--primary` dot with a 2px surface ring, top-right of the
>    filter button, rendered only when any group is off its "All …" default. Its whole job is to
>    stop an owner reading "all clear" while a filter hides the failing site.
> 5. **The business name in the subtitle.** Design: `Mehta Group · All businesses · 198 of 210
online`. **This is NOT missing and needs no contract.** `LiveGridScreen.tsx:92-99` already
>    resolves it: `workspaces.find(w => w.tenantId === activeWorkspaceId)?.displayLabel`, from
>    `useServices()`. `displayLabel` comes from the **discovery** response, not from any camera or
>    site route, and the same lookup is already shipped in `HomeHeader.tsx:52`,
>    `useCameraDetail.ts:44`, `MoreHubScreen.tsx:37` and `BusinessOverviewScreen.tsx:69`. The
>    segment is omitted only in the one honest case: a gateway that was never handed a
>    realm→name map echoes the tenant id back as the label, and printing an id is worse than
>    printing nothing. **Do not add a backend field for this** — see the correction to Missing
>    contract 1.
>
> The search field is a genuine hole in the design: markup line 321 is a styled `<span>` in a well
> with **no handler, no results state and no "no matches" copy**. The build's
> `No cameras or sites match "<search>".` and its `No cameras yet` empty state are the build's own
> copy filling that hole. Keep them; do not cite them as design.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx`
- Test: `apps/mobile/tests/render/v2/live-grid.render.test.tsx`

**Interfaces:**

- Consumes: `AppShell`, `TextField`, `ResourceBoundary`, `SectionHeader`, `EmptyState`,
  `CameraPreviewCard`, `buildLiveTree` (**not** `groupLiveCameras` — see Task 3's correction),
  `filterLiveCameras`, `useCapability`, `useTheme`.
- Produces:
  - `LiveGridScreen({ state, apiBaseUrl, requestTicket, onOpenCamera, onRetry, screenFocused, appActive })`
    where `state: ResourceState<LiveCamera[]>` and
    `requestTicket: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>`.

  There is no `sites` prop and no `onOpenAccount` prop. `AppShell` reads both the site list and the
  account action from `useServices()`; passing `sites={[]}` would render an empty site switcher over
  a workspace that has sites, and threading `onOpenAccount` down through the navigator, the screen
  and every render test is a chain that exists only to hand the shell something it already has.

  **CORRECTED:** this paragraph used to say a capped page reaches `status: 'partial'` and paints a
  "Showing N · more not loaded" banner. `/live/cameras` is **unpaginated** — it accepts only
  `siteId` (`mobile-live.controller.ts:73-75`) — so there is no cap to detect and no banner to
  paint. See the correction in Task 8 Step 1. Do not fabricate a truncation warning.

  Column count is derived from width: **2 below 600dp, 4 at or above** — the design's `--lcols`
  (markup line 1148). The build currently uses 3 (`LiveGridScreen.tsx:81`).

**The list is a `FlatList` from the outset.** Rendering every tile inside a `ScrollView` with
`visible` hard-coded `true` would open one WebSocket per camera in the tenant — 200 cameras, 200
sockets — for however long it takes a later task to swap the container. That intermediate state is
not shippable, so the viewport-driven version is the only version.

**The list items are flattened tree rows, not cameras, and not the flat zone headings this
paragraph used to describe.** One item is a site row, a floor row, a zone row, or a run of up to
`columns` camera tiles — `{kind:'site'} | {kind:'floor'} | {kind:'zone'} | {kind:'cameras'}`, from
`buildLiveTree` (Task 3). **A collapsed node contributes no descendant rows at all**, which is what
keeps a 210-camera tenant at zero open sockets until the owner opens a zone. Viewability therefore
resolves at the granularity of a single row of tiles, which is what genuine viewport membership
means here, and every heading level rides in the same list without a second one. Expansion state is
a `Set<string>` of node keys, empty on mount.

**Tile width is computed from the gap.** Two `width: '50%'` tiles plus the row's `gap` exceed 100%
and wrap to one tile per row. Subtract the gaps and the screen padding first. Every spacing value
used comes from the declared scale (`spacing.xxs: 4, xs: 8, sm: 12, md: 16, …`); expressions like
`theme.spacing.xxs / 2` produce a 2dp value that is on no scale at all.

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

// Projected rows. The upstream payload rows carry
// { id, cameraId, agentId, name, siteId, floorId, zoneId, zoneLabel, status, fps,
// alertCount, lnprEnabled } (mobile-live.service.ts:92-111): a name, a zoneLabel, a
// three-state string status, and no boolean online, no siteName, no resourceId and no
// timestamp.
const cameras = [
  {
    id: 'camera-1',
    cameraId: 'cam-01',
    resourceId: 'camera-1',
    agentId: 'agent-1',
    streamable: true,
    name: 'Main Gate',
    location: 'HQ \u00B7 Entrance',
    zone: 'Entrance',
    health: 'online',
  },
  {
    id: 'camera-2',
    cameraId: 'cam-02',
    resourceId: 'camera-2',
    agentId: 'agent-1',
    streamable: true,
    name: 'Bay 1',
    location: 'HQ \u00B7 Loading',
    zone: 'Loading',
    health: 'offline',
  },
];

const props = {
  apiBaseUrl: 'https://app.veyviz.com/api',
  requestTicket: jest.fn(),
  onOpenCamera: jest.fn(),
  onRetry: jest.fn(),
  screenFocused: true,
  appActive: true,
};

const showAll = (view: ReturnType<typeof wrap>) => {
  // FlatList does not run a layout pass under jest, so viewability never fires on its
  // own. Announce every row as viewable, the way the platform does after first layout.
  const list = view.UNSAFE_getByType(require('react-native').FlatList);
  const rows = list.props.data.filter((row: { kind: string }) => row.kind === 'cameras');
  list.props.onViewableItemsChanged({ viewableItems: rows.map((item: unknown) => ({ item })) });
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

  it('streams nothing until the platform reports what is actually on screen', () => {
    // Every tile mounted and streaming is the failure mode this list exists to avoid:
    // a 200-camera tenant would otherwise open 200 WebSockets on entering the tab.
    const { useNativeSdPreview } = require('../../../src/native/hooks/useNativeSdPreview');
    useNativeSdPreview.mockClear();
    wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
    );
    for (const call of useNativeSdPreview.mock.calls) {
      expect(call[0].active).toBe(false);
    }
  });

  it('pauses a tile once it scrolls out of the viewport', () => {
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
    );
    showAll(view);
    expect(view.queryByText('Live view paused')).toBeNull();

    // Report only the first row of tiles as viewable; the rest must stop.
    const list = view.UNSAFE_getByType(require('react-native').FlatList);
    const firstCameraRow = list.props.data.find((row: { kind: string }) => row.kind === 'cameras');
    list.props.onViewableItemsChanged({ viewableItems: [{ item: firstCameraRow }] });

    expect(view.getAllByText('Live view paused')).toHaveLength(1);
    // A tile we stopped on purpose is paused, never offline.
    expect(view.queryByText('Camera unavailable')).toBeNull();
  });

  // DELETED (verification 2026-07-27). This test asserted a "Showing 50 · more not
  // loaded" banner on the claim "the server caps at DEFAULT_PAGE_LIMIT = 50". That claim
  // is false: MobileLiveCamerasQuerySchema accepts ONLY `siteId` — no page, no limit
  // (mobile-live.controller.ts:73-75) — and getLiveGroups sends only siteId. The
  // prose claim was removed in the correction pass; this test was not, and a test is
  // what an implementer actually builds to. Write NO truncation assertion for this
  // screen. A tenant with exactly 50 cameras must not be told half its estate is hidden.

  it('lays tiles out at a width that leaves room for the gap between them', () => {
    // Two 50%-wide tiles plus the row gap overflow the row and wrap to one per row.
    const view = wrap(
      <LiveGridScreen
        {...props}
        state={{ status: 'ready', data: cameras, error: null, truncated: null }}
      />,
    );
    const { width } = require('react-native').Dimensions.get('window');
    const tile = view.getAllByTestId(/^live-tile-/)[0];
    // Two tiles, one 8dp gap, inside 16dp of screen padding on each side.
    expect(tile.props.style.width * 2 + 8).toBeLessThanOrEqual(width - 32);
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/live-grid.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

> **⚠ THE SAMPLE BELOW IS SUPERSEDED FROM `toRows` DOWNWARDS.** It builds the flat
> zone-heading-plus-tile-rows wall — the design's _rejected_ option (prototype computes exactly this
> at line 1189 and never renders it). Take from it only the parts that are still right: the
> `FlatList`, `viewabilityConfig`/`onViewableItemsChanged` pinned in `useRef`, the tile-width
> arithmetic, and the capability/empty branches. **Replace `groupLiveCameras`/`toRows`/`GridRow`
> with `buildLiveTree` and a flattened tree row union** — `{kind:'site'} | {kind:'floor'} |
{kind:'zone'} | {kind:'cameras'}` — where a collapsed node contributes no descendant rows at all.
> That collapse is not cosmetic: it is what keeps a 210-camera tenant at zero open sockets until the
> owner opens a zone. Expansion state is a `Set<string>` of node keys, empty on mount.
>
> Column count: the sample below has already been corrected to **4 at the tablet breakpoint, 2
> below it** — the design's `--lcols` is `tablet ? 4 : 2` (markup line 1148). It is the shipped
> `LiveGridScreen.tsx:84` that still reads `3 : 2` and has to change.

```tsx
// apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx
import React, { useMemo, useRef, useState } from 'react';
import { FlatList, View, useWindowDimensions } from 'react-native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';
import {
  AppShell,
  EmptyState,
  ResourceBoundary,
  SectionHeader,
  TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import { CameraPreviewCard } from './components';
import { filterLiveCameras, groupLiveCameras, type LiveCamera } from './liveProjection';

const TABLET_BREAKPOINT = 600;

// One list item is either a zone heading or a single row of up to `columns` tiles.
// Rows rather than cameras, so viewability is reported at the granularity the user
// actually scrolls, and the zone headings ride along in the same list.
type GridRow =
  | { kind: 'heading'; key: string; title: string }
  | { kind: 'cameras'; key: string; cameras: LiveCamera[] };

function toRows(groups: ReturnType<typeof groupLiveCameras>, columns: number): GridRow[] {
  const rows: GridRow[] = [];
  for (const group of groups) {
    rows.push({ kind: 'heading', key: `heading:${group.key}`, title: group.title });
    for (let index = 0; index < group.cameras.length; index += columns) {
      const cameras = group.cameras.slice(index, index + columns);
      rows.push({ kind: 'cameras', key: `row:${group.key}:${index}`, cameras });
    }
  }
  return rows;
}

export function LiveGridScreen({
  state,
  apiBaseUrl,
  requestTicket,
  onOpenCamera,
  onRetry,
  screenFocused,
  appActive,
}: {
  state: ResourceState<LiveCamera[]>;
  apiBaseUrl: string;
  requestTicket: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  onOpenCamera: (camera: LiveCamera, lastFrameUri: string | undefined) => void;
  onRetry: () => void;
  screenFocused: boolean;
  appActive: boolean;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const liveEnabled = useCapability('live');
  const [search, setSearch] = useState('');
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(new Set());
  // 4, not 3: the design's `--lcols` is `tablet ? 4 : 2` (markup line 1148).
  const columns = width >= TABLET_BREAKPOINT ? 4 : 2;

  // Screen padding and the gap between tiles are subtracted before the division.
  // `width: '50%'` on two tiles plus a gap overflows the row and wraps to one per row.
  // Both values are declared scale steps; nothing here divides a token.
  const screenPadding = theme.spacing.md;
  const gap = theme.spacing.xs;
  const tileWidth = (width - screenPadding * 2 - gap * (columns - 1)) / columns;

  const rows = useMemo(
    () => toRows(groupLiveCameras(filterLiveCameras(state.data ?? [], search)), columns),
    [state.data, search, columns],
  );

  // React Native warns and can throw if either identity changes between renders, so
  // both are pinned for the lifetime of the screen.
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 40 }).current;
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item: GridRow }> }) => {
      const ids = new Set<string>();
      for (const entry of viewableItems) {
        if (entry.item?.kind === 'cameras') {
          for (const camera of entry.item.cameras) ids.add(camera.id);
        }
      }
      setVisibleIds(ids);
    },
  ).current;

  if (!liveEnabled) {
    return (
      // No onOpenAccount prop: AppShell reads the account action from useServices().
      <AppShell title="Live">
        <EmptyState
          icon="videocam-off"
          title="Live view is not available here"
          body="This workspace does not include live camera viewing."
        />
      </AppShell>
    );
  }

  return (
    <AppShell title="Live">
      <View style={{ flex: 1, padding: screenPadding, gap: theme.spacing.md }}>
        <TextField label="Search cameras" onChangeText={setSearch} value={search} />

        <ResourceBoundary
          state={state}
          emptyTitle="No cameras here"
          emptyBody="No cameras are set up for the places you can see."
          onRetry={onRetry}
        >
          {() => (
            <FlatList
              contentContainerStyle={{ gap: theme.spacing.xs }}
              data={rows}
              keyExtractor={(row) => row.key}
              // Until the platform reports a first viewability pass, no tile is
              // considered on screen and no socket opens. That pass lands on the frame
              // after layout; the alternative is guessing, and guessing high is how a
              // 200-camera tenant opens 200 sockets.
              onViewableItemsChanged={onViewableItemsChanged}
              viewabilityConfig={viewabilityConfig}
              renderItem={({ item }) =>
                item.kind === 'heading' ? (
                  <SectionHeader title={item.title} />
                ) : (
                  <View style={{ flexDirection: 'row', gap }}>
                    {item.cameras.map((camera) => (
                      <View
                        key={camera.id}
                        testID={`live-tile-${camera.id}`}
                        style={{ width: tileWidth }}
                      >
                        <CameraPreviewCard
                          apiBaseUrl={apiBaseUrl}
                          appActive={appActive}
                          camera={camera}
                          liveEnabled={liveEnabled}
                          onPress={onOpenCamera}
                          requestTicket={requestTicket}
                          screenFocused={screenFocused}
                          visible={visibleIds.has(camera.id)}
                        />
                      </View>
                    ))}
                  </View>
                )
              }
            />
          )}
        </ResourceBoundary>
      </View>
    </AppShell>
  );
}
```

A row that scrolls out of the viewport drops out of `visibleIds`, every tile in it decides
`active: false`, and `useNativeSdPreview` closes the socket. That is the mechanism the whole
streaming policy rests on, so it is present from the first version of this screen rather than
arriving later — a `ScrollView` with `visible` hard-coded `true` would open one socket per camera
in the tenant for as long as that intermediate state existed.

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/live-grid.render.test.tsx`
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 live grid with substream tiles"
```

---

## Task 6: Fullscreen live — **SCREEN BUILT, SESSION HOOK NOT BUILT**

The only place a WHEP session is ever opened.

> **Correction — what is on disk.** `live/FullscreenLiveScreen.tsx` exists and typechecks;
> `live/useWhepSession.ts` does **not**. Nothing in the app opens a WHEP peer, so every cost claim
> in this plan is still unmeasured. The screen is also unreachable — a repo-wide grep for
> `FullscreenLiveScreen` returns the file and its render test and nothing else. The design specifies
> **eight** doors into it (alert detail "Open live", Home favourites tile, Live tree camera tile,
> camera detail play button, camera detail "Open live view", site overlay "Open live", recordings
> row, Live grid tile); zero are built.
>
> **Against the markup (713–731):**
>
> | Gap            | Design                                                                                                                                                                                                                 | Build                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Scrim          | two-ended gradient: `rgba(0,0,0,.5)` → transparent through the middle 40% → `rgba(0,0,0,.6)`                                                                                                                           | a flat `chrome.color.scrim` = `rgba(0,0,0,0.65)` over the whole picture (`FullscreenLiveScreen.tsx:91`, `design-system/tokens.ts:131`). **The build dims the live video by 65% to solve a legibility problem that only exists at the edges.** The video is the product; fix this with a gradient.                                                                                                                                   |
> | Clock numerals | `font-variant-numeric:tabular-nums` **and** `font-family:'JetBrains Mono',monospace` (markup line 722). DESIGN_SYSTEM line 5 is "Inter (one family) + tabular numerals"; line 17 reserves monospace for plate numbers. | Plain Inter, proportional figures. **This clock reticks every second**, so proportional digits change the string's width on every tick and the timestamp visibly jitters over the video — the one place on the screen where a wobble reads as the stream stuttering. Fix with `fontVariant: ['tabular-nums']`; the app ships no mono face and needs none here, since the design system itself puts monospace on plates, not clocks. |
> | LIVE dot       | `animation:vzpulse 1.2s infinite`                                                                                                                                                                                      | a static `View` (line 133). The pulse is the honesty signal — a frozen dot looks identical to a frozen stream. Must respect reduced-motion.                                                                                                                                                                                                                                                                                         |
> | Action bar     | `padding:16px 16px calc(16px + var(--safeb))`                                                                                                                                                                          | flat `padding: 16` (line 277) — on gesture navigation the three buttons sit under the gesture bar                                                                                                                                                                                                                                                                                                                                   |
> | Back glyph     | chevron-left (`m15 6-6 6 6 6`)                                                                                                                                                                                         | MaterialIcons `arrow-back`                                                                                                                                                                                                                                                                                                                                                                                                          |
> | Tap target     | 42×42 in **both** — below the design system's own 44×44 minimum. Fix in the build regardless of the design.                                                                                                            |
>
> **What the build got right and must keep:** truthful non-live states instead of the design's
> hard-coded `LIVE` (the markup asserts `LIVE` unconditionally, so tapping an unavailable camera
> would show a `LIVE` badge over a black rectangle — the exact thing DESIGN_SYSTEM line 62 forbids);
> the clock rendering only while live; hardware Back exiting fullscreen and consuming the event;
> pinned dark chrome; the device wall clock with its comment saying so.
>
> **Rename `Reconnecting` → `Recovering`.** `previewPolicy.ts:57` emits `Reconnecting`;
> DESIGN_SYSTEM line 61 and the markup's `camVisual` both say `Recovering`. It is currently masked
> at render by `CameraPreviewCard.tsx:17`, which means the wrong string is one refactor away from
> reaching a user.
>
> **The three action buttons are `Recordings` · `Alerts` · `Details`, and two of them are wrong in
> the prototype.** `Recordings` is bound to `noop` (markup line 724, `noop` at line 1157) — a dead
> button, an unfinished wire, not a decision; its destination is the Recordings list scoped to this
> camera. `Alerts` is bound to `tabAlerts`, which drops the owner on the **whole unfiltered Alerts
> tab** while the button sits inside one camera's viewer. Treat per-camera filtering as the intent —
> the camera-detail overlay's own `camAlerts` list proves per-camera alerts are a concept in this
> design.
>
> **`closeOverlay` loses the return path** (markup line 1385 clears `sel` outright), so an owner who
> reached fullscreen from an alert is dropped on a bare tab having lost the alert they were reading.
> Task 8 must give this screen a real back destination, not a state reset.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/useWhepSession.ts`
- Create: `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx`
- Test: `apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx`

**Interfaces:**

- Consumes: `NativeLiveGridPlaybackPool`
  (`.start({ resourceId, cameraId, agentId? }, onRemoteStreamUrl) => Promise<MobileApiResult<…>>`,
  `.stop(identity)`), `NativeLiveVideoSurface` (`streamUrl` and `onClose` required; `cameraLabel`,
  `locationLabel`, `sessionState`, `onMore`, `onTeardown` optional), `useIsFocused` from
  `@react-navigation/native`.
- Produces:
  - `useWhepSession({ pool, camera, enabled }): { streamUrl: string | undefined; sessionState: 'connecting' | 'live' | 'recovering' | 'unavailable'; message: string | null; retry: () => void }`
  - `FullscreenLiveScreen({ camera, pool, posterUri, onClose, onOpenDetail })`

**Three things this screen has to get right.**

1. **The session follows focus, not mount.** Tapping More pushes Camera detail on top of
   fullscreen; fullscreen stays mounted, so an unmount-only teardown holds the peer and its H.265
   transcode lease open for as long as the user reads a static page. That is precisely the cost this
   plan claims to remove, leaking on the most likely path through the screen. `enabled` comes from
   `useIsFocused()`.
2. **`pool.start` needs a `.catch`.** It is `async` and reaches `requestStreamToken`, which calls
   `requireIdentifier` on `resourceId`, `agentId` and `cameraId` and **throws** on a blank one
   (`veyvizPorts.ts:635-643`). An unhandled rejection leaves `sessionState` on `'connecting'`
   forever, with a spinner and no retry.
3. **The close control is not part of the video.** `NativeLiveVideoSurface` owns the close button,
   and it only renders when there is a `streamUrl`. Rendering the error branch instead of the
   surface therefore removes the only way out of a full-bleed error screen. Render the close control
   unconditionally, above and outside the state branch.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { FullscreenLiveScreen } from '../../../src/redesign-v2/live/FullscreenLiveScreen';

let focused = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => focused }));

// A projected row from the real payload: resourceId is the row id, not the cameraId.
const camera = {
  id: 'camera-1',
  cameraId: 'cam-01',
  resourceId: 'camera-1',
  agentId: 'agent-1',
  streamable: true,
  name: 'Main Gate',
  location: 'HQ \u00B7 Entrance',
  zone: 'Entrance',
  health: 'online',
};

function createPool(behaviour: 'ok' | 'fail' | 'throw') {
  return {
    // The real pool awaits a session load and a stream-token round trip before it can
    // ever call back, so this one must too. A fake that calls onRemoteStreamUrl
    // synchronously sets streamUrl before render() returns, and the poster-frame test
    // can then never observe the state it exists to check.
    start: jest.fn(async (_identity, onRemoteStreamUrl) => {
      await Promise.resolve();
      if (behaviour === 'throw') {
        // requireIdentifier throws on a blank resourceId/agentId/cameraId
        // (veyvizPorts.ts:635-643), which surfaces here as a rejection.
        throw new Error('A valid identifier is required.');
      }
      if (behaviour === 'fail') {
        return {
          ok: false,
          error: {
            code: 'MOBILE_WHEP_UNAVAILABLE',
            message: 'Live view is busy.',
            retryable: true,
          },
          meta: {},
        };
      }
      onRemoteStreamUrl('stream://main-gate');
      return { ok: true, data: { cameraId: 'cam-01', status: 'connected' }, meta: {} };
    }),
    stop: jest.fn(async () => undefined),
    stopAll: jest.fn(async () => undefined),
  };
}

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

beforeEach(() => {
  focused = true;
});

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
    await waitFor(() =>
      expect(pool.stop).toHaveBeenCalledWith(
        expect.objectContaining({ resourceId: 'camera-1', cameraId: 'cam-01', agentId: 'agent-1' }),
      ),
    );
  });

  it('starts the session against the resource id, not the camera id', async () => {
    const pool = createPool('ok');
    wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri={undefined}
        onClose={jest.fn()}
        onOpenDetail={jest.fn()}
      />,
    );
    await waitFor(() => expect(pool.start).toHaveBeenCalled());
    expect(pool.start.mock.calls[0][0]).toEqual({
      resourceId: 'camera-1',
      cameraId: 'cam-01',
      agentId: 'agent-1',
    });
  });

  it('releases the peer and its lease when the screen loses focus, not only on unmount', async () => {
    // Tapping More pushes Camera detail on top of this screen. It stays mounted, so an
    // unmount-only teardown holds the peer and its H.265 transcode lease open for the
    // whole time the user is reading a static page - the exact cost this plan removes.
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

    focused = false;
    view.rerender(
      <ThemeProvider scheme="dark">
        <FullscreenLiveScreen
          camera={camera}
          pool={pool as never}
          posterUri={undefined}
          onClose={jest.fn()}
          onOpenDetail={jest.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => expect(pool.stop).toHaveBeenCalled());
    expect(pool.start).toHaveBeenCalledTimes(1);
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
    // The pool is async, as the real one is, so the poster is what the first frame
    // shows. If the fake resolved synchronously, streamUrl would already be set before
    // render() returned and this assertion could never fail - or pass.
    expect(view.getByLabelText('Last picture from Main Gate')).toBeTruthy();
  });

  it('reports an unavailable camera in the gateway wording, with a retry', async () => {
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
    expect(view.getByText('Live view is busy.')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('leaves a way out of the error screen', async () => {
    // The close control lives inside NativeLiveVideoSurface, which only renders when
    // there is a stream. Swapping the surface for an error state therefore strands the
    // user on a full-bleed error with nothing to press.
    const onClose = jest.fn();
    const pool = createPool('fail');
    const view = wrap(
      <FullscreenLiveScreen
        camera={camera}
        pool={pool as never}
        posterUri={undefined}
        onClose={onClose}
        onOpenDetail={jest.fn()}
      />,
    );
    await waitFor(() => expect(view.getByText('Camera unavailable')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Close live view' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('a rejected start becomes an error the user can act on, not a permanent spinner', async () => {
    // pool.start is async and reaches requireIdentifier, which throws on a blank
    // identifier. Without a .catch the rejection is unhandled and the screen sits on
    // 'connecting' for as long as the user is willing to wait.
    const pool = createPool('throw');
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
  pool,
  camera,
  enabled,
}: {
  pool: NativeLiveGridPlaybackPool;
  camera: LiveCamera;
  enabled: boolean;
}) {
  const [streamUrl, setStreamUrl] = useState<string | undefined>();
  const [sessionState, setSessionState] = useState<WhepSessionState>('connecting');
  const [message, setMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // A camera with no agent id cannot be keyed by the pool at all: gridKey returns
    // undefined without one (nativeLiveGridPlaybackPool.ts:154-160). Say so plainly
    // instead of sending a request that cannot succeed and blaming the camera for it.
    if (!camera.streamable) {
      setSessionState('unavailable');
      setMessage('Live view is not set up for this camera.');
      return undefined;
    }
    if (!enabled) return undefined;

    let cancelled = false;
    // resourceId comes off the projected row, which took it from the payload's `id`.
    // All three identifiers must be non-empty or requireIdentifier throws inside
    // requestStreamToken and gridKey refuses to key the session.
    const identity = {
      resourceId: camera.resourceId,
      cameraId: camera.cameraId,
      agentId: camera.agentId ?? undefined,
    };

    setSessionState('connecting');
    setStreamUrl(undefined);
    setMessage(null);

    void pool
      .start(identity, (url) => {
        if (!cancelled) {
          setStreamUrl(url);
          setSessionState(url ? 'live' : 'recovering');
        }
      })
      .then((result) => {
        if (cancelled || result.ok) return;
        setSessionState('unavailable');
        setMessage(result.error.message);
      })
      // start() is async and requestStreamToken calls requireIdentifier, which throws
      // synchronously on a blank identifier (veyvizPorts.ts:635-643). Without this the
      // rejection is unhandled and the screen stays on 'connecting' forever.
      .catch(() => {
        if (cancelled) return;
        setSessionState('unavailable');
        setMessage(null);
      });

    // Always release the peer and its compatibility lease. A leaked lease is a
    // leaked server transcode that nobody is watching. This runs when `enabled` goes
    // false as well as on unmount, which is what covers the push-to-detail path.
    return () => {
      cancelled = true;
      void pool.stop(identity);
    };
  }, [
    pool,
    camera.resourceId,
    camera.cameraId,
    camera.agentId,
    camera.streamable,
    enabled,
    attempt,
  ]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { streamUrl, sessionState, message, retry };
}
```

- [ ] **Step 4: Write `FullscreenLiveScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';

import type { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import { NativeLiveVideoSurface } from '../../native/media/NativeLiveVideoSurface';
import { ErrorState, IconButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { LiveCamera } from './liveProjection';
import { useWhepSession } from './useWhepSession';

export function FullscreenLiveScreen({
  camera,
  pool,
  posterUri,
  onClose,
  onOpenDetail,
}: {
  camera: LiveCamera;
  pool: NativeLiveGridPlaybackPool;
  posterUri: string | undefined;
  onClose: () => void;
  onOpenDetail: (camera: LiveCamera) => void;
}) {
  const theme = useTheme();
  // Pushing Camera detail on top of this screen leaves it mounted. Binding the session
  // to focus rather than to mount is what actually releases the peer and its H.265
  // transcode lease while the user is on a page that shows no video.
  const focused = useIsFocused();
  const { streamUrl, sessionState, message, retry } = useWhepSession({
    pool,
    camera,
    enabled: focused,
  });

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

      {sessionState === 'unavailable' ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <ErrorState
            title="Camera unavailable"
            body={message ?? 'We could not start live view for this camera.'}
            onRetry={retry}
          />
        </View>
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

      {/* NativeLiveVideoSurface owns the close button, and it only renders once there
          is a stream. Outside that one case - connecting, poster-only, and every error
          - this is the only way off a full-bleed screen, so it renders unconditionally
          and outside the state branch. */}
      {streamUrl ? null : (
        <View
          style={{
            position: 'absolute',
            top: theme.spacing.md,
            left: theme.spacing.md,
          }}
        >
          <IconButton accessibilityLabel="Close live view" icon="close" onPress={onClose} />
        </View>
      )}
    </View>
  );
}
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/fullscreen-live.render.test.tsx`
  Expected: PASS — eight tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): open a live session only in fullscreen, with an instant poster frame"
```

---

## Task 7: Camera detail screen — **BUILT, differently and better**

> **Correction — this task shipped as a self-fetching screen, not a props-only one.** On disk:
> `live/CameraDetailScreen.tsx` (takes `cameraId`, not a `camera` object),
> `live/useCameraDetail.ts` and `live/cameraDetailProjection.ts`. The hook fetches
> `getCameraDetail`, `listSites`, `listZones`, `getAlerts` (filtered to this camera) and
> `getRecordings` in parallel (`useCameraDetail.ts:21-31`), and reports which of those failed rather
> than presenting a page missing its alerts as a page with no alerts. That is what the design's
> overlay actually needs, so the props signature written below is superseded.
>
> **Everything the design's camera overlay (markup 817–865) asks for, and where it stands:**
>
> | Element                                                                      | Purpose for the owner                                            | State                                                                                                                                                                                                                                                                            |
> | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Header `Camera` / camera name, back chevron                                  | "which camera am I on"                                           | built                                                                                                                                                                                                                                                                            |
> | 200px preview strip with a `Live` pill and a centre play button → fullscreen | "show me this now"                                               | **not built** — needs Task 8's navigator                                                                                                                                                                                                                                         |
> | Four location chips: business · site · floor · zone                          | "where in my world is this"                                      | **partial** — `cameraDetailProjection.ts:96-98` produces business, site and zone. **There is no floor**, because no endpoint returns a floor name. Three chips, not four.                                                                                                        |
> | `Status` card: `Live · healthy`                                              | "can I trust this camera"                                        | built (`cameraHealthLabel`)                                                                                                                                                                                                                                                      |
> | `Last frame` card: `Just now`                                                | "is this picture current, or is the camera quietly dead"         | built, fed from `updatedAt` (see below)                                                                                                                                                                                                                                          |
> | `Recent alerts` list, coloured left border, uppercase tone, relative time    | "has the system already caught something here"                   | built                                                                                                                                                                                                                                                                            |
> | `Recordings from this camera` list with durations                            | "what happened before now"                                       | **built with a client-side filter** — `getRecordings` has no `cameraId` parameter, so `useCameraDetail.ts:49` filters the site's page. A busy site can push this camera's recordings off the page and the screen will honestly show fewer than exist. See **Missing contracts**. |
> | `Open live view` primary button                                              | the same intent as the play button, at the bottom of a long page | **not built** — needs Task 8                                                                                                                                                                                                                                                     |
>
> **The "no timestamp" paragraph below is stale for this screen.** It is still true of the
> `/live/cameras` row, which carries no timestamp at all. But this screen fetches
> `GET /api/mobile/v1/cameras`, whose row **does** carry `updatedAt`, and
> `cameraDetailProjection.ts:103` already uses it as `lastFrameAt`. Keep the honesty caveat: the
> design labels this card `Last frame`, and `updatedAt` is a registry-row update time, not a proof
> that a frame arrived. If the two ever diverge, the card is lying quietly — the label is the
> promise, not the field name.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx`
- Test: `apps/mobile/tests/render/v2/camera-detail.render.test.tsx`

**Interfaces:**

- Consumes: `AppShell`, `HumanLocationLabel`, `StatusPill`, `SecondaryButton`, `SectionHeader`,
  `useCapability`.
- Produces:
  - `CameraDetailScreen({ camera, onBack, onOpenLive, onOpenRecordings, onOpenAlerts })`

  **No freshness label, and no timestamp prop of any kind.** The `/live/cameras` row carries no
  `lastSeenAt`, no `lastHeartbeatAt` and no `updatedAt` (`mobile-live.service.ts:92-111`), so a
  `FreshnessLabel` on this screen would read "unknown" for every camera in every tenant — the exact
  defect this task once claimed to fix. `getCameraDetail` does carry `updatedAt`
  (`contracts.ts:304`); if a freshness line is wanted later it needs an explicit second fetch and a
  prop fed from that response, not from `LiveCamera`. Do not ship the label with no data behind it.

  No `sites` prop and no `onOpenAccount` prop — `AppShell` reads both from `useServices()`.
  `onBack` is required because this is a pushed screen.

  **Health is three-state.** `camera.health` is `'online' | 'offline' | 'degraded' | null`. A
  degraded camera is a **known fault** (`contracts.ts:303`, `projection.ts:65-74`) and must render a
  real degraded state. Only `null` — a row with no `status` at all — is "Status unknown".

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/camera-detail.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { CameraDetailScreen } from '../../../src/redesign-v2/live/CameraDetailScreen';

// A projected row. Identifiers deliberately look like identifiers so the "never render
// an identifier" assertions below have something to catch.
const camera = {
  id: 'camera-uuid-1',
  cameraId: 'cam-uuid-1',
  resourceId: 'camera-uuid-1',
  agentId: 'agent-uuid-1',
  streamable: true,
  name: 'Main Gate',
  location: 'HQ \u00B7 Entrance',
  zone: 'Entrance',
  health: 'online',
};

const props = {
  camera,
  onBack: jest.fn(),
  onOpenLive: jest.fn(),
  onOpenRecordings: jest.fn(),
  onOpenAlerts: jest.fn(),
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
    expect(view.getByText('HQ \u00B7 Entrance')).toBeTruthy();
  });

  it('never shows raw identifiers to a normal user', () => {
    const view = wrap(<CameraDetailScreen {...props} />);
    for (const id of ['camera-uuid-1', 'cam-uuid-1', 'agent-uuid-1']) {
      expect(view.queryByText(id)).toBeNull();
    }
  });

  it('omits the location line entirely rather than showing an identifier', () => {
    const view = wrap(
      <CameraDetailScreen {...props} camera={{ ...camera, location: '', zone: null }} />,
    );
    expect(view.queryByText('HQ \u00B7 Entrance')).toBeNull();
    expect(view.queryByText('camera-uuid-1')).toBeNull();
    expect(view.getByText('Main Gate')).toBeTruthy();
  });

  it('claims no freshness, because the payload carries no timestamp', () => {
    // mobile-live.service.ts:92-111 emits no lastSeenAt, lastHeartbeatAt or updatedAt.
    // A FreshnessLabel fed from this row reads "unknown" for every camera in every
    // tenant, so the screen renders none at all rather than a permanent placeholder.
    const view = wrap(<CameraDetailScreen {...props} />);
    expect(view.queryByText(/Last seen/)).toBeNull();
  });

  it('renders a degraded camera as a real fault, not as unknown', () => {
    // contracts.ts:303 is z.enum(['online','offline','degraded']) and
    // projection.ts:65-74 funnels every unrecognised value into 'degraded'. It is a
    // known fault; showing "Status unknown" hides every degraded camera in the estate.
    const view = wrap(<CameraDetailScreen {...props} camera={{ ...camera, health: 'degraded' }} />);
    expect(view.getByText('Needs attention')).toBeTruthy();
    expect(view.queryByText('Status unknown')).toBeNull();
    expect(view.queryByText('Working normally')).toBeNull();
  });

  it('calls a camera with no status unknown, and only that camera', () => {
    const view = wrap(<CameraDetailScreen {...props} camera={{ ...camera, health: null }} />);
    expect(view.getByText('Status unknown')).toBeTruthy();
  });

  it('gives a pushed screen a way back', () => {
    const view = wrap(<CameraDetailScreen {...props} />);
    fireEvent.press(view.getByRole('button', { name: 'Back' }));
    expect(props.onBack).toHaveBeenCalled();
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
  AppShell,
  HumanLocationLabel,
  SecondaryButton,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { LiveCamera } from './liveProjection';

// Four states, because the server enum has three members plus absent
// (contracts.ts:303). 'degraded' is a KNOWN fault: projection.ts:65-74 funnels every
// value the server did not recognise into it, so mapping it to "Status unknown" hides
// every genuinely degraded camera in the estate behind a neutral pill.
const HEALTH_PILL = {
  online: { tone: 'healthy' as const, icon: 'check-circle', label: 'Working normally' },
  offline: { tone: 'danger' as const, icon: 'videocam-off', label: 'Camera unavailable' },
  degraded: { tone: 'warning' as const, icon: 'error-outline', label: 'Needs attention' },
};
const HEALTH_UNKNOWN = {
  tone: 'neutral' as const,
  icon: 'help-outline',
  label: 'Status unknown',
};

export function CameraDetailScreen({
  camera,
  onBack,
  onOpenLive,
  onOpenRecordings,
  onOpenAlerts,
}: {
  camera: LiveCamera;
  onBack: () => void;
  onOpenLive: (camera: LiveCamera) => void;
  onOpenRecordings: (camera: LiveCamera) => void;
  onOpenAlerts: (camera: LiveCamera) => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');

  // Only a row with no status at all is unknown.
  const health = camera.health ? HEALTH_PILL[camera.health] : HEALTH_UNKNOWN;

  const [site, zone] = camera.location.split(' \u00B7 ');

  return (
    <AppShell title={camera.name} onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {camera.name}
        </Text>

        {/* Human location chain only. Camera, agent and resource identifiers are never
            rendered, and a chain that resolved to nothing is omitted rather than
            replaced with an identifier. */}
        {camera.location ? <HumanLocationLabel site={site} zone={zone} /> : null}

        {/* No FreshnessLabel. The /live/cameras row carries no timestamp of any kind
            (mobile-live.service.ts:92-111), so one here would read "unknown" for every
            camera in every tenant. getCameraDetail carries updatedAt
            (contracts.ts:304) if a freshness line is ever wanted; it costs an explicit
            second fetch and a prop fed from that response. */}
        <StatusPill icon={health.icon} label={health.label} tone={health.tone} />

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
  Expected: PASS — eight tests.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 camera detail screen"
```

---

## Task 8: Live navigator and wiring — **THE BLOCKER. Nothing above is reachable without it.**

Loads the cameras, owns the stack, and mounts the tab.

> **Correction.** The sentence that used to sit here — "the grid already drives real viewport
> visibility" — is false. `LiveGridScreen.tsx:96` is a `ScrollView`. Viewability and streaming are
> still to be built, in Task 5, before this task can claim any of its cost savings.
>
> **Two names are already fixed elsewhere and this navigator must match them, not choose its own:**
>
> - `navigation/routes.ts:65-68` declares `Live: ['LiveGrid', 'CameraDetail']`. Those are the screen
>   names the stack must register.
> - `navigation/linking.ts:21` routes a `camera` notification to `{ tab: 'Live', screen:
'CameraDetail', paramName: 'cameraId' }`, and `linking.ts:43` maps the deep link `live` to this
>   tab. A notification that names a screen this navigator does not mount routes nowhere.
> - `CameraDetail` takes `{ cameraId: string }` — matching the built screen, which fetches its own
>   data. Do not pass a `camera` object through navigation params.
>
> **Fullscreen is not a stack screen.** In the design it is a full-bleed overlay that covers the tab
> bar (markup line 714, `z-index:30`). Present it as a modal/transparent route above the tabs, or as
> an overlay sibling to `InsightsOverlayProvider` — a pushed stack screen keeps the tab bar visible
> and breaks the "the room just went dark" intent. It must also remember where it was opened from,
> because the design's own `closeOverlay` does not (Task 6).
>
> **`insights/InsightsOverlay.tsx` is already mounted app-wide** by `navigation/AppTabs.tsx:35`.
> This navigator does not mount Insights; it only gives `LiveGridScreen` the open handler for the
> top-bar button.

**Files:**

- Create: `apps/mobile/src/redesign-v2/live/useLiveCameras.ts`
- Create: `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/tabs/LiveTab.tsx` (the one-line tab registration
  this group owns — see the authoritative Tab registration section at the top of this file)
- Test: `apps/mobile/tests/render/v2/live-navigator.render.test.tsx`

**Neither `AppTabs.tsx` nor `RedesignV2App.tsx` appears in that list, and neither is edited.** They
are written once, in foundation revision R6, and are off-limits to every feature plan. There is no
`liveTab.ts`.

**Interfaces:**

- Consumes: `useServices()` from `../state/ServicesContext`, returning at least
  `{ api: VeyvizApiPorts; session: AuthSession; livePool: NativeLiveGridPlaybackPool; names: NameMaps }`.
  `onOpenAccount` is on `Services` too, but this plan never reads it — `AppShell` takes it from the
  same context itself.
- Consumes: `PAGE_LIMIT` and `useResource` from `../state/useResource` (revision R5).
- Produces:
  - `useLiveCameras({ api, session, names, siteId }): ResourceState<LiveCamera[]> & { reload: () => void }`
  - `LiveNavigator()` — **no props**, and a **default export** as well as a named one.
  - `LiveStackParamList`, with `CameraDetail: { cameraId: string }`.

  `LiveNavigator` takes no props and passes no `sites`. Everything it needs comes from
  `useServices()`, and `AppShell` reads the site list and the account action from the same place;
  threading `api`, `session` and `sessions` down from `RedesignV2App` and then hard-coding
  `sites={[]}` was how the site switcher ended up empty on workspaces that have sites.

  **The default export is load-bearing.** `LiveTab.tsx` is `export { default } from
'../../live/LiveNavigator';`. A named export alone makes that re-export `undefined`, the tab
  silently keeps R6's placeholder, and every test in this plan still passes because navigator render
  tests mount `LiveNavigator` directly and never go through `AppTabs`.

- [ ] **Step 1: Write `useLiveCameras.ts`**

```ts
// apps/mobile/src/redesign-v2/live/useLiveCameras.ts
import { useCallback } from 'react';

import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
// CORRECTED: `../state/nameResolution` does not exist; these live at ./records.
// PAGE_LIMIT is no longer imported - see the truncation correction below.
import type { NameMaps } from './records';
import { useResource } from '../state/useResource';
import { projectLiveCameras, type LiveCamera } from './liveProjection';

export function useLiveCameras(input: {
  api: VeyvizApiPorts;
  session: AuthSession;
  names: NameMaps;
  siteId?: string;
}) {
  const { api, session, names, siteId } = input;

  const loader = useCallback(async () => {
    const result = await api.getLiveGroups(session, siteId ? { siteId } : undefined);
    if (!result.ok) return { ok: false as const, error: result.error };
    // The maps are the fallback for a row whose name was really its id
    // (mobile-live.service.ts:97), so they travel with the projection.
    const cameras = projectLiveCameras(result.data, names);
    return {
      ok: true as const,
      data: cameras,
      // CORRECTED 2026-07-27. The old line here was
      //   truncation: { shown: cameras.length, capped: cameras.length >= PAGE_LIMIT }
      // on the claim that "the server caps this list at DEFAULT_PAGE_LIMIT = 50".
      // It does not. GET /api/mobile/v1/live/cameras accepts ONLY `siteId` -
      // no page, no limit (MobileLiveCamerasQuerySchema,
      // mobile-live.controller.ts:73-75) - and getLiveGroups sends only siteId
      // (veyvizPorts.ts:616-623). The endpoint is unpaginated.
      //
      // That old line would have painted "Showing 50 · more not loaded" over a
      // tenant that truthfully has exactly 50 cameras: a fabricated warning, which
      // is the same class of lie as a fabricated zero. There is nothing to detect,
      // so nothing is claimed.
      //
      // If the upstream live service turns out to cap internally, the fix is a
      // total on the response envelope (Missing contracts #2), not a guess from
      // the array length.
    };
  }, [api, session, names, siteId]);

  // No `deps` option - R5 removed it. `loader` is already useCallback-wrapped on
  // siteId above, and a caller-supplied array gave the effect variable arity.
  return useResource<LiveCamera[]>(loader, {
    isEmpty: (cameras) => cameras.length === 0,
  });
}
```

- [ ] **Step 2: Write the navigator render test**

```tsx
// apps/mobile/tests/render/v2/live-navigator.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { buildNameMaps } from '../../../src/redesign-v2/state/nameResolution';
import LiveTab from '../../../src/redesign-v2/navigation/tabs/LiveTab';
import LiveNavigatorDefault, { LiveNavigator } from '../../../src/redesign-v2/live/LiveNavigator';

jest.mock('../../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: jest.fn(() => ({ status: 'idle' })),
}));

// The live-cameras payload as mobile-live.service.ts:92-111 builds it: it carries name
// and zoneLabel, and no timestamp of any kind.
const liveRows = [
  {
    id: 'camera-1',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    name: 'Main Gate',
    siteId: 'site-1',
    zoneLabel: 'Entrance',
    status: 'online',
  },
];

const services = {
  api: {
    getLiveGroups: jest.fn(async () => ({ ok: true, data: liveRows, meta: {} })),
    getCameraDetail: jest.fn(async () => ({ ok: true, data: liveRows[0], meta: {} })),
    requestSdPreviewTicket: jest.fn(async () => ({ ok: true, data: {}, meta: {} })),
  },
  session: { principalId: 'p1' },
  livePool: { start: jest.fn(async () => undefined), stop: jest.fn(), stopAll: jest.fn() },
  names: buildNameMaps({
    cameras: [{ id: 'camera-1', cameraId: 'cam-01', name: 'Main Gate' }],
    sites: [{ id: 'site-1', name: 'HQ' }],
    zones: [],
  }),
  sites: [{ id: 'site-1', name: 'HQ' }],
  onOpenAccount: jest.fn(),
};

const wrap = (initialState?: object) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer initialState={initialState as never}>
              <LiveNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('LiveNavigator', () => {
  it('renders the real payload as named cameras rather than an empty grid', async () => {
    // Discarding the row's own name made this render "No cameras here" against the
    // repo's own mock server.
    const view = wrap();
    await waitFor(() => expect(view.getByText('Main Gate')).toBeTruthy());
    expect(view.queryByText('No cameras here')).toBeNull();
    expect(view.queryByText('cam-01')).toBeNull();
  });

  it('groups by the zone name the row actually carries', async () => {
    // zoneLabel, not zoneName. Reading the wrong key put every camera in the estate
    // under "Other cameras" while the real zone name sat unread on the row.
    const view = wrap();
    await waitFor(() => expect(view.getByText('Entrance')).toBeTruthy());
    expect(view.queryByText('Other cameras')).toBeNull();
  });

  it('takes no props, so no caller can hard-code an empty site list', () => {
    expect(LiveNavigator.length).toBe(0);
  });

  it('is the default export, which is what the tab entry file re-exports', () => {
    // LiveTab.tsx is `export { default } from '../../live/LiveNavigator'`. A named
    // export alone makes that undefined, the tab silently keeps R6's placeholder, and
    // every other test in this file still passes because they mount the navigator
    // directly and never go through AppTabs.
    expect(LiveNavigatorDefault).toBe(LiveNavigator);
    expect(LiveTab).toBe(LiveNavigator);
  });

  it('opens Camera detail from route params, as a notification tap or deep link does', async () => {
    // The route arrives carrying a cameraId and nothing else: no row was tapped, so
    // there is no navigator-local selection to read. Depending on one meant every deep
    // link and every notification tap landed on a blank screen.
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });
    await waitFor(() => expect(view.getByText('Main Gate')).toBeTruthy());
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
  });
});
```

- [ ] **Step 3: Write `LiveNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/live/LiveNavigator.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AppShell, LoadingSkeleton } from '../design-system/components';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { CameraDetailScreen } from './CameraDetailScreen';
import { FullscreenLiveScreen } from './FullscreenLiveScreen';
import { LiveGridScreen } from './LiveGridScreen';
import { useLiveCameras } from './useLiveCameras';
import { projectLiveCameras, type LiveCamera } from './liveProjection';

// Camera detail is reachable from a notification tap and from a deep link, both of
// which arrive with a cameraId and no loaded list, so the id travels in the route.
export type LiveStackParamList = {
  LiveGrid: undefined;
  FullscreenLive: undefined;
  CameraDetail: { cameraId: string };
};

const Stack = createNativeStackNavigator<LiveStackParamList>();

// A real component, not a render callback, so its hooks have somewhere stable to live.
// It resolves the route's cameraId against the loaded list and fetches on a miss.
// Reading a navigator-local selection instead rendered blank for every arrival that
// did not come from tapping a tile.
function CameraDetailRoute({
  cameraId,
  cameras,
  onBack,
  onOpenLive,
  onOpenRecordings,
  onOpenAlerts,
}: {
  cameraId: string;
  cameras: readonly LiveCamera[];
  onBack: () => void;
  onOpenLive: (camera: LiveCamera) => void;
  onOpenRecordings: (camera: LiveCamera) => void;
  onOpenAlerts: (camera: LiveCamera) => void;
}) {
  const { api, session, names } = useServices();
  const found = cameras.find((row) => row.cameraId === cameraId || row.id === cameraId) ?? null;
  const [fetched, setFetched] = useState<LiveCamera | null>(null);

  useEffect(() => {
    if (found || !cameraId) return undefined;
    let cancelled = false;
    void api.getCameraDetail(session, cameraId).then((result) => {
      if (cancelled || !result.ok) return;
      setFetched(projectLiveCameras([result.data], names)[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [api, session, names, cameraId, found]);

  const camera = found ?? fetched;
  if (!camera) {
    return (
      <AppShell title="Camera" onBack={onBack}>
        <LoadingSkeleton />
      </AppShell>
    );
  }

  return (
    <CameraDetailScreen
      camera={camera}
      onBack={onBack}
      onOpenAlerts={onOpenAlerts}
      onOpenLive={onOpenLive}
      onOpenRecordings={onOpenRecordings}
    />
  );
}

export function LiveNavigator() {
  // Every runtime and the resolved name maps come from the services seam. Nothing is
  // threaded in, so nothing can be threaded in wrong. onOpenAccount is deliberately
  // not read here: AppShell takes it from the same context.
  const { api, session, livePool, names } = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const state = useLiveCameras({ api, session, names, siteId });
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [camera, setCamera] = useState<LiveCamera | null>(null);
  const [posterUri, setPosterUri] = useState<string | undefined>(undefined);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => subscription.remove();
  }, []);

  // Leaving the tab must release any peer the tab still holds.
  useEffect(() => {
    if (!focused) void livePool.stopAll();
  }, [focused, livePool]);

  useEffect(() => () => void livePool.stopAll(), [livePool]);

  // Stable identity, so the tile's memoised callback never has to fight an inline
  // arrow. requestSdPreviewTicket runs requireIdentifier on both ids and throws on a
  // blank one, so an unstreamable camera is turned back here rather than crashing the
  // preview hook - the tile never activates one, and this is the belt to that brace.
  const requestTicket = useCallback(
    (selected: LiveCamera) =>
      selected.agentId
        ? api.requestSdPreviewTicket(session, {
            agentId: selected.agentId,
            cameraId: selected.cameraId,
          })
        : Promise.resolve({
            ok: false as const,
            error: {
              code: 'MOBILE_VALIDATION_FAILED',
              message: 'Live view is not set up for this camera.',
              retryable: false,
            },
            meta: {},
          }),
    [api, session],
  );

  const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? '';

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="LiveGrid">
        {({ navigation }) => (
          <LiveGridScreen
            apiBaseUrl={apiBaseUrl}
            appActive={appActive}
            onOpenCamera={(selected, lastFrameUri) => {
              setCamera(selected);
              setPosterUri(lastFrameUri);
              navigation.navigate('FullscreenLive');
            }}
            onRetry={state.reload}
            requestTicket={requestTicket}
            screenFocused={focused}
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
              // Fullscreen stays mounted underneath this push. Its session is bound to
              // useIsFocused(), so the peer and its transcode lease are released while
              // the user is on the detail screen and re-acquired on the way back.
              onOpenDetail={(selected) =>
                navigation.navigate('CameraDetail', { cameraId: selected.cameraId })
              }
              pool={livePool}
              posterUri={posterUri}
            />
          ) : null
        }
      </Stack.Screen>

      {/* The cameraId is a route param, not navigator state, so a notification tap or
          a deep link straight to this screen renders the camera instead of nothing. */}
      <Stack.Screen name="CameraDetail">
        {({ navigation, route }) => (
          <CameraDetailRoute
            cameraId={route.params.cameraId}
            cameras={state.data ?? []}
            onBack={() => navigation.goBack()}
            // Cross-tab targets live in the root param list, not in this stack.
            onOpenAlerts={(selected) =>
              navigation.getParent()?.navigate('Alerts', { cameraId: selected.cameraId })
            }
            onOpenLive={(selected) => {
              setCamera(selected);
              setPosterUri(undefined);
              navigation.navigate('FullscreenLive');
            }}
            onOpenRecordings={(selected) =>
              navigation.getParent()?.navigate('Recordings', { cameraId: selected.cameraId })
            }
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}

// The tab entry file is `export { default } from '../../live/LiveNavigator'`. Without
// this line that re-export is undefined and the Live tab silently keeps R6's
// placeholder, with every test in this plan still green.
export default LiveNavigator;
```

- [ ] **Step 4: Register the tab**

  Replace the whole body of the one file this group owns. R6 Step 2 created it as a placeholder;
  `AppTabs.tsx` already imports it statically and is never edited again.

```tsx
// apps/mobile/src/redesign-v2/navigation/tabs/LiveTab.tsx
export { default } from '../../live/LiveNavigator';
```

That is the entire file. Three things it depends on:

- `LiveNavigator` must be a **default export** (`export default LiveNavigator;`, added in Step 3).
  A named export alone makes this re-export `undefined` and the tab silently stays on R6's
  placeholder with every test green.
- `LiveNavigator` must take **no props** — it reads `useServices()`. `AppTabs` renders it as a
  bare `component`, so anything it expects as a prop arrives `undefined`.
- The file is `.tsx` and capitalised exactly `LiveTab.tsx`. A lowercase `liveTab.ts` resolves
  differently in Metro on Windows and is silently ignored: no error, no tab.

**Do not create `liveTab.ts`. Do not edit `AppTabs.tsx` or `RedesignV2App.tsx`.** They are written
once, in R6, and are off-limits to every feature plan — that is what keeps five plans from
colliding in the same two files.

- [ ] **Step 5: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test, plus the five `LiveNavigator` tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): wire the v2 live tab from the services seam"
```

---

## Task 9: Device verification of streaming behaviour — **NOT STARTED**

The cost claims in this plan are only real if the sockets actually stop. Verify, do not assume.

> **Nothing in this tab has ever streamed on a device.** No tile calls `useNativeSdPreview`, no code
> opens a WHEP peer, and the tab itself is a placeholder. Every number in the "Streaming policy"
> table at the top of this file is a prediction, not a measurement. Do not repeat any of them as
> fact until this task passes.
>
> Add a step: **read the screen text back with `uiautomator dump`**, not from a screenshot. A tile
> can look right while the string on it is wrong — that is how `cam-03` reached users on Alerts.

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

- [ ] **Step 4: Confirm the lease is released when fullscreen is pushed over**

  This is the path the design most easily leaks on, and the one a unit test proves least
  convincingly. Open a camera fullscreen on an H.265 camera, confirm the `compatibility-leases`
  acquisition, then tap **More** to open Camera detail. Fullscreen stays mounted underneath.

  Confirm, while sitting on the detail screen:
  - a `live/sessions` teardown or lease release is sent,
  - no lease-renewal traffic continues,
  - no WebRTC statistics are still being produced for that peer.

  Then press Back and confirm the session re-establishes. If the lease survives the push, `enabled`
  is not wired to `useIsFocused()` and the plan's headline cost claim is not true — a server
  transcode is running for a screen showing no video.

- [ ] **Step 5: Confirm instant paint**

  Open a camera and confirm a picture is visible immediately from the poster frame rather than a
  black screen, and that it is replaced by live video without a visible gap.

- [ ] **Step 6: Confirm backgrounding stops everything**

  With the Live tab open, background the app. Confirm all preview sockets close, and that returning
  to the foreground resumes only the visible tiles.

- [ ] **Step 7: Confirm a tile is never a permanent red rectangle**

  Enter the Live tab and watch the first paint. Tiles must read **Connecting**, then **Live**. A
  tile that flashes "Camera unavailable" before its first frame means the five-member status union
  has been collapsed to three somewhere.

- [ ] **Step 8: Confirm no ticket storm**

  With the Live tab open and idle for sixty seconds, count the `live/preview-tickets` requests. The
  expected count is one per visible tile, plus reconnections. A request rate that scales with render
  count is the `requestTicket` identity defect, and it is invisible to every test that mocks
  `useNativeSdPreview`.

- [ ] **Step 9: Record results and commit**

  Append a `Live video` section to `apps/mobile/src/redesign-v2/README.md` recording the codec
  verdict from Task 1 and each verification above.

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 live streaming device verification"
```

---

## Task 10: Retain the last frame when a preview drops — **NOT STARTED**

`useRetainedFrame.ts` does not exist. This is the design system's "No blank black cards" rule
(DESIGN_SYSTEM.md line 62) and it needs no new endpoint, which is why it is the answer rather than a
snapshot route.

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
  Expected: PASS — six contract tests and thirteen render tests.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/live/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): keep the last camera picture when a preview drops"
```

---

## Backend wiring

Every route and permission below was read from source on 2026-07-27. A wrong citation here becomes
wrong code, so each is cited to `file:line`.

The gateway mounts two mobile controllers that matter to this plan:
`@Controller('api/mobile/v1/live')` (`mobile-live.controller.ts:80`) and
`@Controller('api/mobile/v1')` (`mobile-read.controller.ts:67`). Every route below is
`@Roles('admin', 'viewer')` in addition to the permission named.

### Live tab (the tree)

| Endpoint                                  | Permission                                                | Called by                                  | Fields consumed                                        |
| ----------------------------------------- | --------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------ |
| `GET /api/mobile/v1/live/cameras?siteId=` | `camera.streams.read` (`mobile-live.controller.ts:89-91`) | `getLiveGroups` (`veyvizPorts.ts:616-623`) | the full row, built at `mobile-live.service.ts:86-113` |

That row is the **only** payload behind the whole tree, and it is exactly:
`id`, `cameraId`, `agentId`, `name`, `siteId`, `floorId`, `zoneId`, `zoneLabel`, `status`, `fps`,
`alertCount`, `lnprEnabled`. Nothing else.

Projection — `liveProjection.ts` + `live/records.ts`:

- `id` → `resourceId` for the playback pool. There is no `resourceId` field; v1's production reader
  passes `id` (`NativeApp.tsx:633`) and v2 does the same.
- `name` → the tile and fullscreen label, **after rejecting a name equal to `cameraId` or `id`**.
  `mobile-live.service.ts:97` defaults `name` to `cameraId`, so the endpoint hands the app an
  identifier wearing a name's clothes. This is the same defect that put `cam-03` in front of users
  on Alerts. Fall back to the name maps, then to `Unnamed camera`.
- `siteId` → site name via `listSites`. Note `mobile-live.service.ts:98` fills `siteId` from
  `camera.site || camera.siteId`, so it may already be a human site name on some rows. Resolve
  through the map first, keep the raw value only if it is not an id-shaped string.
- `floorId` → the tree's middle level. `mobile-live.service.ts:99` fills it from
  `camera.floorId || camera.floorLabel`. **There is no floors endpoint in api-gateway at all**, so
  when this value is an id there is nothing to resolve it against and the floor level must collapse
  out rather than render the id.
- `zoneLabel` first, else `zoneId` → zone name via `listZones`. Never `zoneName` — that key does not
  exist.
- `status` → `'online' | 'offline' | 'degraded'`, normalised at `mobile-live.service.ts:102-107`
  (anything unrecognised becomes `degraded`, never `null`, so a `null` health only ever means the
  field was absent). **Only `offline` increments a site's offline count.**
- `agentId` → `streamable`. **It is never absent on this endpoint.**
  `mobile-live.service.ts:87-90` is `const id = camera.id?.trim() || camera.cameraId?.trim(); …
if (!id || !cameraId || !agentId) return [];` — the gateway drops an agentless camera from the
  array entirely. Two consequences the plan must not get wrong: (a) no Live tile can ever show
  `Live view not available`, so do not build that state here; (b) **the tree's camera counts are
  the gateway's counts, not the tenant's.** A site whose cameras are all missing an `agentId`
  renders as a site with zero cameras, silently. If the header ever claims `198 of 210`, that 210
  is the streamable total, not the owned total — which is a different number and a different
  promise. Verify on a real tenant before printing it.
- `fps`, `alertCount`, `lnprEnabled` → unused by this plan. `alertCount` is the obvious feed for a
  per-camera alert badge if one is ever wanted.

Supporting reads, both already used by the app:

| Endpoint                   | Permission                                                  | Called by                              |
| -------------------------- | ----------------------------------------------------------- | -------------------------------------- |
| `GET /api/mobile/v1/sites` | `topology.sites.read` (`mobile-read.controller.ts:135-137`) | `listSites` (`veyvizPorts.ts:565`)     |
| `GET /api/zones`           | `topology.zones.read` (`zones.controller.ts:26-28`)         | `listZones` (`veyvizPorts.ts:566-567`) |

**`listZones` is the one cross-surface call in this plan.** It does not hit a mobile route; it hits
the shared web topology API. See **Web application impact**.

### Previews (grid tiles)

| Endpoint                                   | Permission                                                  | Called by                                           | Consumed                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `POST /api/mobile/v1/live/preview-tickets` | `camera.streams.read` (`mobile-live.controller.ts:131-133`) | `requestSdPreviewTicket` (`veyvizPorts.ts:661-670`) | `{ ticket, expiresInMs }` → handed to `useNativeSdPreview`, which opens the MJPEG WebSocket |

Body is `{ agentId, cameraId }`, both through `requireIdentifier`, which **throws synchronously** on
a blank value. A camera with no `agentId` must never reach this call.

### Fullscreen (WHEP)

| Endpoint                                                   | Permission                                                  | Called by                                                                         | Consumed                                                                                                                                                                               |
| ---------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/mobile/v1/live/sessions`                        | `camera.streams.read` (`mobile-live.controller.ts:110-112`) | `requestStreamToken` (`veyvizPorts.ts:635-660`), via `NativeLiveGridPlaybackPool` | `MobileWhepSessionDescriptor`: `whepEndpoint`, `streamToken`, `variant` (`sd` \| `sd_h264`), `expiresAt`/`expiresInSec`, and `compatibilityLease { leaseId, expiresAt, renewAfterMs }` |
| `PATCH /api/mobile/v1/live/compatibility-leases/:leaseId`  | `camera.streams.read` (`mobile-live.controller.ts:152-154`) | the pool's lease renewal                                                          | keeps the server transcode alive                                                                                                                                                       |
| `DELETE /api/mobile/v1/live/compatibility-leases/:leaseId` | `camera.streams.read` (`mobile-live.controller.ts:175-177`) | teardown                                                                          | **releasing this is the cost claim.** A leaked lease is a leaked server transcode.                                                                                                     |
| `ALL /api/mobile/v1/live/whep/*`                           | `camera.streams.read` (`mobile-live.controller.ts:201-203`) | the WebRTC negotiation itself                                                     | SDP in, SDP out                                                                                                                                                                        |

Body for `sessions` is `{ cameraId, agentId, resourceId }`. `quality: 'hd'` is rejected client-side
at `veyvizPorts.ts:644-648` before it can reach the gateway schema. The `sd_h264` variant — and
therefore the lease — is taken only when Task 1's probe says this device cannot offer H.265.

### Camera detail

| Endpoint                                              | Permission                                                       | Called by                                                        | Fields consumed                                                                                                                                                                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/mobile/v1/cameras?cameraId=&page=1&limit=1` | **`camera.registry.read`** (`mobile-read.controller.ts:341-343`) | `getCameraDetail` (`veyvizPorts.ts:624-634`)                     | `name`, `siteId`, `zoneId`, `status`, `updatedAt`                                                                                                                                                                                               |
| `GET /api/mobile/v1/sites`                            | `topology.sites.read`                                            | `listSites`                                                      | site name chip                                                                                                                                                                                                                                  |
| `GET /api/zones`                                      | `topology.zones.read`                                            | `listZones`                                                      | zone name chip                                                                                                                                                                                                                                  |
| `GET /api/mobile/v1/alerts?cameraId=`                 | `alerts.alerts.read` (`mobile-read.controller.ts:361-363`)       | `getAlerts` (`veyvizPorts.ts:480`, filter marshalled at `:1120`) | `id`, `title`, `severity`, `occurredAt` → the `Recent alerts` list. `cameraId` **is** a real server-side filter: `MobileV1AlertQuerySchema` extends `MobileV1ListQuerySchema`, which declares it (`libs/contracts/src/mobile-v1.ts:12`, `:27`). |
| `GET /api/mobile/v1/recordings?siteId=`               | `recording.files.read` (`mobile-read.controller.ts:445-447`)     | `getRecordings` (`veyvizPorts.ts:739-748`)                       | filtered to this camera **client-side** at `useCameraDetail.ts:49` — see Missing contracts #5                                                                                                                                                   |

**Camera detail enforces a different permission from the Live tab.** `camera.registry.read`, not
`camera.streams.read`. A viewer granted streams but not registry can watch a camera and cannot open
its detail page. Task 8 must gate the "Details" affordance on the registry permission, or the button
leads to a 403 — and the app must say "you do not have access to this", never show an error code.

Alert tone on this screen is derived from `severity` alone (`cameraDetailProjection.ts:53-60`),
because an alert row carries no `category` or `type` that crosses the boundary. The design's uppercase
tone strings are `Urgent` / `Attention` / `Needs review` — plain English, not the raw severity value.

---

## Missing contracts

Everything the design displays that no endpoint sends today. "Additive-safe" means adding an optional
field to a mobile-only response; anything touching a shared route is flagged.

| #   | What the design shows                                         | Where                                                             | What would have to be added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Safe?                                                                                        |
| --- | ------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | ~~**Business / workspace display name**~~ — `Mehta Group · …` | Live header (markup 319), camera detail chip 1                    | **NOT MISSING. Struck 2026-07-28 on verification.** The name already reaches the app on the **discovery** response as `displayLabel`, and five shipped screens already render it: `LiveGridScreen.tsx:92-99`, `HomeHeader.tsx:52`, `useCameraDetail.ts:44`, `MoreHubScreen.tsx:37`, `BusinessOverviewScreen.tsx:69`. The earlier claim that "the app has only the signed-in person's email" was false. The only real gap is the honest one: when the gateway has no realm→name map it echoes the tenant id, and the app correctly prints nothing rather than an id. **Add no field. Touch no route.**                                                         | n/a — nothing to add                                                                         |
| 2   | **Portfolio online / total across the scope** — `198 of 210`  | Live header                                                       | **Probably already computable.** `/live/cameras` accepts only `siteId` — no `page`, no `limit` (`mobile-live.controller.ts:73-75`) — so the array is the whole scope as far as the gateway is concerned, and counting it is honest. What is _not_ provable from this repo is whether the upstream live service caps internally. Confirm on a real tenant with more than 50 cameras; if it caps, add `meta.total` / `meta.online` to the envelope.                                                                                                                                                                                                             | **Additive-safe** if it turns out to be needed                                               |
| 3   | **Floor display name**                                        | Live tree middle level (markup 335), camera detail chip 3         | `floorId` arrives (`mobile-live.service.ts:99`) but **no floors endpoint exists anywhere in api-gateway**. Needs `GET /api/mobile/v1/floors` or a `floorLabel` on the camera row, mirroring `zoneLabel`.                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `floorLabel` on the mobile camera row is **additive-safe**; a floors endpoint is new surface |
| 4   | **Site / floor / zone facet lists for the filter sheet**      | Filter sheet (markup 514–547)                                     | `listSites` covers sites. Zones come from the shared `/api/zones`. Floors have no source (see 3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | see 3                                                                                        |
| 5   | **A camera's recordings**                                     | `Recordings from this camera` (markup 887)                        | **Half of this already exists.** The gateway route validates with `MobileV1ListQuerySchema`, which declares `cameraId` (`libs/contracts/src/mobile-v1.ts:12`, route at `mobile-read.controller.ts:451`), and forwards the query verbatim to the experience service (`mobile-experience.client.ts:346-354`). The mobile client is what drops it: `getRecordings` takes `(session, siteId, page)` only (`veyvizPorts.ts:372-376`, `:739-748`). **Do this first: widen the port, then check on a real tenant whether the downstream experience service actually filters — that part is not in this repo.** Only if it does not is a real contract change needed. | **Additive-safe**, and probably not a contract change at all                                 |
| 6   | **A genuine last-frame time**                                 | `Last frame` card (markup 838)                                    | Only `updatedAt` exists, and only on the registry row. A `lastFrameAt` on the `/live/cameras` row would let both the tile and the detail page tell the truth.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **Additive-safe**                                                                            |
| 7   | **Per-camera alert count for the fullscreen `Alerts` button** | markup 725                                                        | `alertCount` **already arrives** on the live row (`mobile-live.service.ts:109`) and is currently discarded. Nothing to add — just consume it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | already there                                                                                |
| 8   | **A camera snapshot / poster still**                          | every non-live tile; DESIGN_SYSTEM line 62 "No blank black cards" | The web app uses `camera.snapshotUrl` (`sd-playback-surface.tsx:127`). **The mobile API has no snapshot route.** Task 10's retained-frame approach avoids needing one; a real snapshot route would be better on cold start.                                                                                                                                                                                                                                                                                                                                                                                                                                   | new surface                                                                                  |

---

## Web application impact

`services/api-gateway` serves both this phone app and the website at `app.veyviz.com`. **The decision
already taken: every change here is built and proven LOCALLY only. Nothing is deployed. Production
changes go through Cloud Build, Terraform and Helm, and only on a separate explicit instruction.**

| Change                                                                     | Shared with web?                                                                  | What could break                                                                                                                                                                                                                      | How to avoid it                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta.total` / `meta.online` on `/api/mobile/v1/live/cameras` (contract 2) | No — `api/mobile/v1/live` is a mobile-only controller                             | Nothing on web. Mobile clients that ignore `meta` are unaffected.                                                                                                                                                                     | Add to the envelope, not to the row array. Keep the row shape byte-identical.                                                                                                                                                                                                    |
| `floorLabel` on the mobile camera row (contract 3)                         | No                                                                                | Nothing on web                                                                                                                                                                                                                        | Optional field, absent when unknown. **Never** default it to `floorId` — that is precisely the `name = cameraId` mistake at `mobile-live.service.ts:97` repeated one field over.                                                                                                 |
| Sending `cameraId` on `GET /api/mobile/v1/recordings` (contract 5)         | No — mobile-only controller, and the schema already accepts it                    | Nothing on web                                                                                                                                                                                                                        | Client-side change only in the first instance. Verify the downstream filter works before removing the client-side filter at `useCameraDetail.ts:49`; removing it on the strength of the schema alone would silently show the whole site's recordings under one camera's heading. |
| `lastFrameAt` on the live camera row (contract 6)                          | No                                                                                | Nothing on web                                                                                                                                                                                                                        | Optional. Absent must render "unknown", never "just now".                                                                                                                                                                                                                        |
| ~~Business display name (contract 1)~~                                     | **No change — struck.** The name already arrives via discovery as `displayLabel`. | Nothing. The risk here was self-inflicted: this row proposed touching `GET /api/sites`, a route the website shares, to fetch a string the phone already had.                                                                          | **Do nothing.** Do not touch `api/sites`.                                                                                                                                                                                                                                        |
| **`listZones` → `GET /api/zones`** (`veyvizPorts.ts:566-567`)              | **Yes — this is the one shared route the mobile app already calls.**              | Nothing today; it is a plain read. The risk is future: any change made to `/api/zones` "for mobile" changes a route the website depends on, and mobile's own permission (`topology.zones.read`) is enforced by the shared controller. | Do not modify `/api/zones`. If mobile needs a different zone shape, add `GET /api/mobile/v1/zones` alongside it and switch `listZones` to that. Leave the web route alone.                                                                                                       |
| A camera snapshot route (contract 8)                                       | Web has `camera.snapshotUrl` on its own payload                                   | Nothing, if added as a new mobile route                                                                                                                                                                                               | New surface, new permission decision, new storage read path. Out of scope for this plan — Task 10's retained frame is the lazy answer and needs no endpoint at all.                                                                                                              |

**Local proof for any of these:** focused tests for the changed area, then
`pnpm run release:docker:verify`. Do not run a Helm rollout from this plan.

---

## Open decisions — a human has to answer these, no file does

1. **`Live view not available`** (`previewPolicy.ts:43`) — add it to DESIGN_SYSTEM's state list, or
   fold it into `Camera unavailable`? It is honest and it blames the right party, but the design
   system currently names six states and this is a seventh. **Narrowed by verification:** on the
   Live tab the answer is neither — the gateway drops agentless cameras
   (`mobile-live.service.ts:87-90`), so the state is unreachable there. The live question is only
   whether camera detail needs it.
2. **Do the Live counts mean what the owner thinks they mean?** Because the gateway drops
   agentless cameras, `N cameras` on a site card is _streamable_ cameras, not _owned_ cameras. A
   camera the owner paid for and that is missing an agent id disappears from Live with no trace.
   Is that silence acceptable, or does the owner need to be told "3 cameras at this site cannot be
   shown"? Nobody has decided; today the app just omits them.
3. **Cameras with no resolvable site.** `liveProjection.ts:21` invents an `Other cameras` bucket.
   The design has no such bucket. Do they appear at the top of the tree, at the bottom, or is an
   unplaced camera a data problem the owner should be told about?
4. **The fullscreen `Alerts` button** — per-camera (what the label promises) or the whole Alerts tab
   (what the prototype wires)? The camera-detail overlay proves per-camera alerts exist as a concept.
5. **The Live search field** — the design specifies no behaviour at all. Filter the tree in place,
   or replace it with a flat result list? The build currently filters in place.
6. **Whether `updatedAt` may be labelled `Last frame`** on camera detail, given it is a registry-row
   update time and not proof that a frame arrived.

---

## Follow-on plans

- Alerts group: list, detail, evidence viewer, filter sheet, action sheet. **Built.**
- More group, including the people-watchlist match feed and vehicle activity. Insights is **not** a
  follow-on plan — it is an overlay opened from the top bar of this very screen, and it is already
  built at `insights/InsightsOverlay.tsx` and mounted at `navigation/AppTabs.tsx:35`.
- Responsive, accessibility and release readiness.
