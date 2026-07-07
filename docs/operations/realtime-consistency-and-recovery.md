# Realtime consistency and recovery guide

## Scope

This runbook documents consistency behavior for:

1. Alerts websocket stream (`/ws/alerts`)
2. Occupancy dashboard realtime updates
3. Signaling events
4. MQTT bridge fanout paths

## Consistency model

1. Source-of-truth events are faned out through Redis pub/sub channels.
2. Every running instance subscribes to the same channels and forwards to its connected clients.
3. Local in-memory connection maps are transport state only; business state is not owned in memory.

## Transient-loss windows and mitigations

1. Client reconnect gap:
   - Risk: messages published while client is disconnected are not replayed automatically.
   - Mitigation: UI performs refresh pull after reconnect (`dashboard snapshot`, list APIs).
2. Redis outage:
   - Risk: cross-instance fanout pauses; only same-instance local events can be seen.
   - Mitigation: fail closed for protected operations, health alerts for Redis, and forced UI refresh fallback.
3. Instance crash:
   - Risk: connected sockets on that instance drop; in-flight unsent socket frames are lost.
   - Mitigation: client auto-reconnect + re-fetch baseline data; session/ticket revalidation on reconnect.
4. Ticket/session revocation race:
   - Risk: short window before revocation fanout reaches all instances.
   - Mitigation: revocation channel fanout + per-request/session checks, immediate disconnect on sid/jti match.

## Recovery behavior by stream

1. Alerts/occupancy websocket:
   - Recover by reconnecting websocket with a new short-lived ticket.
   - UI re-fetches dashboard snapshot and alert list to close missed-event gap.
2. Signaling:
   - Recover by reconnecting signaling socket and renegotiating peer sessions.
3. MQTT bridge:
   - Recover by reconnecting bridge clients and resubscribing topics.

## Redis-down policy

1. Security-sensitive paths remain enforced (no token fallback).
2. Realtime fanout degrades; system remains operable via pull APIs.
3. Operators should restore Redis and verify:
   - websocket message propagation across instances
   - revocation channel delivery
   - alert fanout latency

## Verification checklist

1. Start 2+ service instances for websocket/signaling capable components.
2. Publish one alert event and confirm both instances forward it.
3. Revoke one session (`sid` or `jti`) and confirm immediate disconnect on all instances.
4. Stop Redis briefly, confirm pull APIs still serve dashboard/alerts data.
5. Restore Redis, confirm fanout resumes without service restart.

