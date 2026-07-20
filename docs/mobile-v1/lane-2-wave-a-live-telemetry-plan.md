# Lane 2 Wave-A: Live telemetry and recovery contract

Status: preparation only; no shared implementation is authorized until Lane 0 freezes the P0 contracts.

## Current implementation map

| Concern                       | Current owner file                                           | Current behavior                                                                               | Gap                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WHEP negotiation and teardown | `apps/mobile/src/services/mobileWhepSessionRuntime.ts`       | Authenticated ICE, gateway-only WHEP endpoint, first renderable-frame gate, peer/lease cleanup | Exposes only `connected` or generic API failure; no lifecycle state, stop reason, attempt/session correlation or recovery callback                                 |
| Compatibility lease           | `mobileWhepSessionRuntime.ts`                                | Renews on a timer; releases on close/start failure                                             | Renewal failure silently calls generic stop; no fresh descriptor/credentials/session recovery; release reason vocabulary is only `route_changed`/`playback_failed` |
| Live-grid WHEP budget         | `apps/mobile/src/native/media/nativeLiveGridPlaybackPool.ts` | Bounds concurrent visible sessions and stops cards as visibility changes                       | Capacity rejection and visibility eviction are not classified; no state event reaches the card                                                                     |
| Grid card                     | `apps/mobile/src/native/components/LivePreviewCard.tsx`      | WHEP first, one-frame WebSocket fallback; local `idle/connecting/live/unavailable`             | WHEP and image-preview state machines are disjoint; generic messages; cleanup cannot distinguish offscreen pause from failure                                      |
| Grid visibility               | `apps/mobile/src/native/screens/LiveScreen.tsx`              | Maintains a phone/tablet visible preview budget                                                | Eviction has no `preview_budget_evicted` event; viewability callback is not proof of stop completion                                                               |
| Still-preview fallback        | `apps/mobile/src/native/hooks/useNativeSdPreview.ts`         | 5-second attempt timeout, 15-second startup deadline, bounded retry, background close          | No reason codes/correlation; foreground reuses hook-local lifecycle rather than an explicit fresh-session transition                                               |
| Fullscreen surface            | `apps/mobile/src/native/media/NativeLiveVideoSurface.tsx`    | Renders `connecting/live/recovering/unavailable`; invokes cleanup on unmount                   | State is supplied externally and is not driven by WHEP telemetry; unsupported controls are rendered disabled instead of hidden                                     |
| Native media facade           | `apps/mobile/src/native/media/nativeMediaCoordinator.ts`     | Requests SD live handoff and forwards background/navigation cleanup                            | Returns presentation messages, not a typed lifecycle/result contract                                                                                               |
| Shell integration             | `apps/mobile/src/native/NativeApp.tsx` (Lane 4 only)         | Starts fullscreen/grid and stops all on background                                             | Must only consume Lane 2 adapter/events; Lane 2 must not edit this file                                                                                            |

## Required common state machine

States: `idle`, `requesting`, `connecting`, `playing`, `recovering`, `paused`, `offline`, `unavailable`.

Allowed transitions:

- `idle -> requesting`: visible/opened and authorized target selected.
- `requesting -> connecting`: fresh descriptor, stream token and compatibility lease obtained.
- `connecting -> playing`: remote track is attached and a renderable first frame is proven.
- `requesting|connecting -> recovering`: retryable acquisition, ICE, WHEP or first-frame failure within retry budget.
- `playing -> recovering`: peer disconnect/failure, lease-renewal failure or expired stream credential.
- `requesting|connecting|playing|recovering -> paused`: offscreen, preview-budget eviction or app background.
- `paused -> requesting`: visible/foreground again; always acquire a fresh descriptor and credentials.
- `* -> offline`: authoritative camera/source state says offline.
- `* -> unavailable`: denied, non-retryable capability/source failure, or exhausted bounded recovery.
- `* -> idle`: explicit close/navigation/logout/dispose after local teardown.

No transition may call a session `playing` before a renderable frame. Offscreen and background are intentional pauses, not degradation.

## Stop-reason contract

The Lane 2 adapter should emit a redacted event with: `attemptId`, opaque `sessionCorrelationId` supplied by the server when available, canonical `cameraResourceId`, `surface` (`dashboard`, `live_grid`, `fullscreen`), previous state, next state, reason, retryable, attempt number, elapsed milliseconds, and timestamp. It must never emit tokens, SDP, ICE credentials, endpoints, signed URLs or private addresses.

Required reasons:

- Intentional pause: `offscreen`, `preview_budget_evicted`, `app_backgrounded`.
- Recoverable transport: `peer_disconnected`, `peer_failed`, `lease_renewal_failed`, `stream_token_expired`, `first_frame_timeout`, `network_unavailable`.
- Terminal/domain: `camera_source_unavailable`, `permission_denied`.

Additional internal reasons needed for deterministic cleanup/tests: `user_closed`, `navigation_away`, `session_replaced`, `invalid_descriptor`, `webrtc_unavailable`, `ice_credentials_unavailable`, `whep_negotiation_failed`, `render_attach_failed`, `recovery_exhausted`. These must map to stable user states and not raw error text.

## Implementation sequence after contract lock

1. Add a lane-owned live lifecycle coordinator and immutable event/reason types outside shared DTO/controller files.
2. Refactor `NativeMobileWhepSessionRuntime` to accept an explicit stop context and emit stage/reason events for request, negotiation, first frame, peer state, renewal and teardown.
3. On `peer_disconnected`, `peer_failed`, `lease_renewal_failed`, `stream_token_expired`, and foreground return: tear down locally first, release the old lease boundedly, then call the supplied descriptor provider and build a completely fresh WHEP peer/session. Never reuse old token, descriptor, peer or lease.
4. Refactor the grid pool to return/emit `paused` with `offscreen` or `preview_budget_evicted`, rather than representing budget policy as failure. Preserve its bounded capacity.
5. Give `LivePreviewCard` one adapter-owned lifecycle state. Keep the still-preview path as an explicit fallback transport, not a second source of truth.
6. Expose typed state and callbacks for Lane 4 to wire into `NativeApp.tsx` and fullscreen. Lane 4 decides visibility of Quality/Snapshot/Recordings/Audio/More from frozen capabilities.
7. Add backend correlation fields only if the existing descriptor/session response lacks an opaque safe correlation ID; coordinate that schema with Lane 0.

## Focused acceptance tests

- Runtime: first frame success; first-frame timeout; invalid descriptor; ICE unavailable; 401/403 permission denial; WHEP 401 token expiry; WHEP 404/503 source unavailable; peer disconnected; peer failed; lease renewal non-2xx/timeout; teardown idempotency; secret-redacted telemetry.
- Recovery: each recoverable reason obtains a new descriptor/token/lease and creates a new peer; old resources close first; bounded backoff/jitter; exhaustion becomes `unavailable/recovery_exhausted`.
- Lifecycle: background becomes `paused/app_backgrounded`; foreground obtains fresh credentials; navigation/user close does not reconnect; offscreen and budget eviction are `paused`, not `unavailable`.
- Grid: phone/tablet preview budget, rapid scroll races, session replacement, duplicate stop, fallback activation, no simultaneous WHEP and image socket.
- Fullscreen adapter: exact status rendering, retry action, close cleanup and capability-driven control omission. Lane 4 owns the rendered-control integration tests.
- Physical Galaxy F22 (later RC gate): first-frame timestamp, 20-minute foreground playback, repeated grid/fullscreen transitions, background/foreground recovery, network loss/restore, H264 compatibility lease renewal/recovery, and proof by rendered frames, not descriptor success.

## Existing focused baseline

`node --test apps/mobile/src/services/mobileWhepSessionRuntime.contract.test.mjs apps/mobile/src/native/media/nativeMediaCoordinator.contract.test.mjs`

Result at Wave A: 19/19 passed. This proves current negotiation/cleanup contracts only; it does not prove the required reason telemetry, fresh-descriptor recovery, endurance or physical-device playback.

## Lane boundaries and dependencies

- Lane 0 must freeze the Mobile live target/capability/error fields and approve any server correlation field.
- Lane 4 alone edits `NativeApp.tsx`, navigation and fullscreen control integration.
- Lane 7 owns Galaxy evidence, endurance harness/results and release artifacts.
- Lane 2 will not edit Web, central Mobile Experience, Gateway controllers/shared DTOs, owner persistence, Helm or generated bundles.
