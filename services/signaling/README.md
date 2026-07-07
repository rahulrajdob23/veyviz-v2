# Signaling Service (`services/signaling`)

This document explains the Express + WebSocket signaling layer that coordinates peer connections between the hub UI and edge agents.

---

## 1. High-Level Primer

- **Purpose**: Bridge SDP offers/answers and ICE candidates between viewers (web clients) and camera agents.
- **Behavior**: Exposes a REST endpoint for ICE server hints and SDP offers, plus a WebSocket endpoint that maintains rooms and relays signaling messages.
- **Users**: The React dashboard (viewers) and onsite agents that produce HD (WebRTC) streams.

---

## 2. Architecture Overview

- **Runtime**: Express for HTTP + `ws` for WebSockets, written in TypeScript and compiled to CommonJS.
- **Key flow** (`src/index.ts`):
  - Builds an Express app with `/healthz`, `/signaling/ice`, and `/signaling/offer`.
  - Creates an HTTP server and attaches a `WebSocketServer` at `/signaling/events`.
  - Tracks rooms → participants, where each participant is an agent or viewer with a stable ID.
  - Recognises three WebSocket message types: `join`, `signal`, and `heartbeat`.
  - Forwards `signal` payloads between peers (offers, answers, ICE candidates) and keeps pending offer promises so HTTP callers can await the agent's SDP.
  - Cleans up on disconnect and rejects in-flight offers if the agent drops offline.
- **Docker**: Multi-stage build mirroring the MQTT bridge (installs deps, compiles, then runs Node in production mode).

---

## 3. Hands-On Guide

### 3.1 Run locally

```bash
pnpm --filter @veyviz/signaling build
pnpm --filter @veyviz/signaling start        # Runs dist/index.js
pnpm --filter @veyviz/signaling start:dev    # Uses tsx watch for hot reload
```

### 3.2 Manual signaling walkthrough

1. Start the service (`pnpm --filter @veyviz/signaling start`).
2. Connect an **agent** WebSocket client to `ws://localhost:5000/signaling/events` and send:
   ```json
   { "type": "join", "payload": { "room": "demo", "id": "agent-1", "role": "agent" } }
   ```
3. Connect a **viewer** client and join with a stable session id:
   ```json
   { "type": "join", "payload": { "room": "demo", "id": "viewer-1", "role": "viewer" } }
   ```
4. The viewer POSTs its SDP offer to `/signaling/offer` (note `sessionId` must match the WebSocket join):
   ```bash
   curl -X POST http://localhost:5000/signaling/offer \
     -H "content-type: application/json" \
     -d '{ "cameraId": "demo", "sessionId": "viewer-1", "sdp": "v=0..." }'
   ```
5. The server forwards a `signal` message to the agent:
   ```json
   {
     "type": "signal",
     "payload": {
       "room": "demo",
       "from": "viewer-1",
       "data": { "type": "offer", "sdp": "v=0...", "correlationId": "123" }
     }
   }
   ```
6. Agent replies with an answer:
   ```json
   {
     "type": "signal",
     "payload": {
       "room": "demo",
       "targetId": "viewer-1",
       "data": { "type": "answer", "sdp": "v=0...", "correlationId": "123" }
     }
   }
   ```
   The pending HTTP request resolves immediately with the agent-provided SDP.
7. Continue trickling ICE candidates in both directions using `signal` messages where `data.type === "candidate"`.

### 3.3 Customisation ideas

- **Room policies**: enforce limits or authentication in the `join` handler.
- **Offer distribution**: current implementation already fanouts answer/error resolution through Redis channels so multiple gateway instances can complete HTTP `/signaling/offer` calls consistently. For true crash-resilient pending-offer durability, replace `pendingOffers` map with Redis-backed storage.
- **Health**: extend the heartbeat interval / enforcement to drop stale connections sooner.

---

## 4. Configuration

| Variable                                                         | Default (compose) | Purpose                                                                                                            |
| ---------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                                           | `5000`            | HTTP + WebSocket listening port.                                                                                   |
| `SIGNALING_MOCK_ANSWER`                                          | `true` (dev)      | When `true`, `/signaling/offer` returns a canned SDP and skips agent coordination. Set to `false` for real agents. |
| `SIGNALING_OFFER_TIMEOUT_MS`                                     | `10000`           | Timeout (ms) while awaiting an agent answer.                                                                       |
| `ICE_STUNS`, `ICE_TURNS`, `TURN_USER`, `TURN_PASS`, `TURN_REALM` | –                 | Populate the ICE server list returned to viewers.                                                                  |

---

## 5. Troubleshooting

| Issue                                     | Cause                                              | Fix                                                                              |
| ----------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| HTTP offer returns `viewer_not_connected` | Viewer did not join the WebSocket room first.      | Join with `type: "join"` before posting the offer.                               |
| Offer times out                           | Agent is offline or failed to reply.               | Verify the agent WebSocket connection and logs.                                  |
| ICE candidates ignored                    | Missing `targetId` or malformed candidate payload. | Ensure `targetId` is the opposing participant ID and send `RTCIceCandidateInit`. |

---

After changes, rebuild via `pnpm --filter @veyviz/signaling build` or `docker compose -f docker-compose.dev.yml up --build signaling`.
