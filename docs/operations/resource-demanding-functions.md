# Resource-Demanding Functions

This document identifies the functions in the Veyviz Enterprise application that are time-consuming, burst-sensitive, or dependent on downstream systems, and records the controls used to preserve availability when those functions are exercised heavily.

## Availability-sensitive functions

| Function | Risk | Control | Code reference |
| --- | --- | --- | --- |
| General API request handling | Burst traffic can consume worker capacity and starve legitimate requests. | Global gateway throttling is enforced with `@nestjs/throttler` and returns `429` when limits are exceeded. | `services/api-gateway/src/app.module.ts` |
| WebSocket ticket issuance | Repeated ticket generation can become an abuse path for real-time access. | The `/api/ws/ticket` endpoint is separately throttled and validated before issuing a token. | `services/api-gateway/src/api/ws/ws-ticket.controller.ts` |
| Downstream IAM / Keycloak admin lookups | Slow or failing IdP dependencies can block user-management flows. | Internal HTTP calls use bounded timeouts and bounded retries and then degrade to deterministic `degraded=true` responses. | `services/api-gateway/src/common/internal-fetch.ts`, `services/api-gateway/src/api/iam/iam.service.ts` |
| Signaling SDP offer exchange | Waiting indefinitely for a remote agent answer would pin request handlers and exhaust capacity. | Pending offers are capped by `SIGNALING_OFFER_TIMEOUT_MS`; superseded offers are rejected and removed. | `services/signaling/src/index.ts` |
| Large request payloads | Oversized bodies can exhaust memory and request processing time. | API body parsing is bounded by `API_BODY_LIMIT` for JSON and URL-encoded bodies. | `services/api-gateway/src/main.ts` |

## Required behavior

- Availability-sensitive endpoints must fail fast instead of waiting indefinitely on downstream systems.
- Security and availability limits must be enforced before expensive work is performed.
- User-visible failure modes must remain deterministic and must not leave partially completed security-sensitive operations.
- When a downstream dependency is unavailable, the application must prefer bounded retries and explicit degraded responses over unbounded blocking.

## Verification links

- Release and regression expectations are tracked in `docs/testing/edge-case-bug-matrix.md`.
- Runtime and controller throttling are implemented in the gateway and signaling code referenced above.
- This document is intended to be cited directly for ASVS controls covering documentation and operational defenses for resource-demanding functions.
