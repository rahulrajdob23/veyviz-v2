# Cryptographic Key Management and Inventory

## Key management policy
- Long-lived application secrets are supplied through environment or platform secret stores and are not hard-coded in deployable source.
- Private signing and shared-secret material is scoped to a single security function and must not be reused across unrelated trust domains without an explicit documented fallback.
- Bearer-equivalent opaque handles and bootstrap tokens must be generated from `crypto.randomBytes(32)` or stronger.
- UUIDs may be used for correlation identifiers or signed token identifiers, but not as standalone bearer secrets.
- Rotation events must invalidate prior handles or tokens where the implementation supports rotation semantics.

## Inventory

| Secret / key material | Location / config owner | Algorithm / usage | Protects | Allowed use | Not allowed use |
|---|---|---|---|---|---|
| `NEXTAUTH_SECRET` | Web auth runtime | NextAuth JWT/session secret | RP session JWTs and fallback stream-token signing | Web-session signing and verification | General inter-service auth or arbitrary HMAC use outside documented fallbacks |
| `KEYCLOAK_CLIENT_SECRET_WEB` | Web OIDC client config | OIDC confidential client secret | Browser RP to Keycloak token exchange | OIDC client authentication for `hub-web` | Application data signing or internal service auth |
| `INTERNAL_SERVICE_TOKEN` | Internal service env secret | Shared secret / request authentication | Internal service-to-service requests and fallback WS ticket signing | Internal API authentication, documented WS-ticket fallback | End-user session signing or browser tokens |
| `WS_TICKET_SECRET` | API gateway env secret | HS256 | Short-lived websocket tickets | Gateway-issued realtime tickets | General-purpose JWT signing for other domains |
| `LIVE_STREAM_TOKEN_SECRET` | Web/media runtime | HS256 HMAC | Short-lived stream access tokens | Stream-token issue/verify only | Session cookies, OIDC, or unrelated API auth |
| Keycloak realm signing keys | Keycloak server | OIDC signing keys | IdP-issued tokens | IdP token signing only | Application-generated HMAC or local bearer secrets |
| Edge TLS certificates | Caddy / ingress | TLS server certificates | HTTPS/WSS edge transport | External transport security | Token signing or data-at-rest encryption |
| Device bootstrap token material | Topology service runtime | Random opaque token + SHA-256 hash at rest | One-time device certificate bootstrap | First-certificate enrollment only | Session IDs or reusable API credentials |
| `webrtc-dtls-ca.key` / `webrtc-dtls-ca.crt` | `webrtc-pki-init` runtime volume `webrtc_pki` | Self-managed private CA for DTLS endpoints | Signing of MediaMTX and TURN DTLS leaf certs | Internal DTLS cert issuance only | Application token/session signing |
| `mediamtx-webrtc.key` / `mediamtx-webrtc.crt` | MediaMTX mount `/run/webrtc-pki` (read-only) | DTLS/TLS server keypair | WebRTC DTLS-SRTP endpoint identity for MediaMTX | MediaMTX WebRTC endpoint only | Shared usage by TURN or application auth |
| `turn-webrtc.key` / `turn-webrtc.crt` | TURN mount `/run/webrtc-pki` (read-only) | DTLS/TLS server keypair | TURN TLS/DTLS endpoint identity | TURN endpoint only | Shared usage by MediaMTX or application auth |

## WebRTC DTLS key lifecycle and protection (V17.2.1)
- Provisioning: `docker-compose.vm.yml` service `webrtc-pki-init` generates a dedicated DTLS CA and separate leaf keys for MediaMTX and TURN before either runtime starts.
- Isolation: private key material is stored in Docker volume `webrtc_pki` and mounted read-only into consumer services at `/run/webrtc-pki`.
- Separation of duties: MediaMTX and TURN use distinct private keys (`mediamtx-webrtc.key`, `turn-webrtc.key`) signed by `webrtc-dtls-ca`.
- File permissions and ownership: `webrtc-pki-init` applies `chmod 640` to private keys and `chmod 644` to certificates; `turn-webrtc.key` is owned by uid/gid `65534` so coturn (`nobody`) can read it, while MediaMTX key material remains root-owned.
- Runtime enforcement: `mediamtx.yml` explicitly binds `webrtcServerKey` and `webrtcServerCert` to the mounted DTLS keypair, and `turn` startup pins `--cert` / `--pkey` to the TURN-specific keypair.
- Rotation: rotate by deleting `webrtc_pki` and restarting `webrtc-pki-init`, `mediamtx`, and `turn`; this regenerates a new CA and leaf certificates and invalidates prior endpoint keys.

### Verification procedure
```bash
docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d webrtc-pki-init mediamtx turn
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec turn ls -l /run/webrtc-pki
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec turn sh -lc "tr '\0' '\n' </proc/1/cmdline | grep -E -- '--cert=|--pkey='"
docker compose -f docker-compose.vm.yml --env-file .env.local.vm run --rm --entrypoint cat mediamtx /mediamtx.yml | grep -E '^webrtc(ServerKey|ServerCert):'
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec turn sh -lc "ls -l /run/webrtc-pki/turn-webrtc.key /run/webrtc-pki/turn-webrtc.crt"
```

## Entropy inventory
- `apps/web/lib/auth/session-store.ts` uses `randomBytes(32).toString('base64url')` for RP session handles. This is security-critical bearer material and exceeds 128 bits of entropy.
- `services/topology/src/services/devices.service.ts` uses `randomBytes(32).toString('base64url')` for one-time bootstrap tokens. This is security-critical bearer material and exceeds 128 bits of entropy.
- `apps/web/lib/stream-token.ts` and `services/api-gateway/src/ws/ws-ticket-store.ts` use UUID `jti` values only as signed token identifiers, not as standalone bearer secrets. Integrity is enforced by HS256/JWT signatures around those identifiers.
- `randomUUID()` usages in request IDs and UI drawing identifiers are non-secret correlation values and are not relied on as authentication or bearer material.

## Rotation and invalidation evidence
- Web RP session re-authentication rotates the stored session handle and deletes the previous handle.
- One-time device bootstrap tokens are hashed at rest and consumed atomically on first use.
- Keycloak refresh token rotation is enabled in the checked-in realm export (`revokeRefreshToken: true`).

## Evidence map
- Web session secret handling and rotation: [apps/web/pages/api/auth/[...nextauth].ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/apps/web/pages/api/auth/[...nextauth].ts), [apps/web/lib/auth/session-store.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/apps/web/lib/auth/session-store.ts)
- Stream-token HMAC signing: [apps/web/lib/stream-token.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/apps/web/lib/stream-token.ts)
- Websocket ticket signing: [services/api-gateway/src/ws/ws-ticket-store.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/ws/ws-ticket-store.ts)
- Device bootstrap tokens: [services/topology/src/services/devices.service.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/topology/src/services/devices.service.ts)
- Keycloak realm rotation settings: [keycloak/realm-demo.json](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/keycloak/realm-demo.json)
- DTLS key generation and runtime binding: [docker-compose.vm.yml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker-compose.vm.yml), [mediamtx.yml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/mediamtx.yml)
- V17 runtime proof automation artifact: [tools/security/asvs/v17-media-transport-proof.mjs](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/tools/security/asvs/v17-media-transport-proof.mjs), [docs/security/asvs/v5.0.0-L2/evidence/v17-media-transport-proof.json](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docs/security/asvs/v5.0.0-L2/evidence/v17-media-transport-proof.json)
