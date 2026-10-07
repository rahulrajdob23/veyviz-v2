# Actual service-client registry read — blocked

One direct normal-UI navigation to source-backed route `https://staging.veyviz.com/en/settings/service-clients`. No second attempt, login or alternative access surface used. Initial page displayed **Legal acceptance required** and **Opening the current legal acceptance page before product access continues.** The app then automatically navigated to the Gated Community Keycloak logout path. Final visible error: **Invalid redirect uri**. No legal agreement, logout or Back to Application control clicked.

Registry did not load. No registered client IDs, current purposes, LPR ingestion permission/camera scope, or Forensics processor callback identity were read. Cannot infer empty registry, missing clients or private-key custody from this denial. Parent's independently qualified configuration remains separate evidence; this attempt adds only the actual route blocker. No V02/V05/V08 acceptance closure.

Existing-session expiry/recovery or redirect repair is a parent dependency. This chat was instructed not to sign in again or mutate sessions, registration, grants or config; stopped after this one bounded visible failure. App-initiated logout redirect is observed, but actual shared-session effects were not checked or claimed. Owned test tab closed; no other tabs closed, no local owner/native services/ADB launched. Pre-read free memory: 2437 MiB; used one existing in-app-browser tab only.

Evidence: `observation.json`, `visible-blocker.png`, `closure.json`. Source route found in `apps/web/app/[locale]/settings/service-clients/page.tsx`; component `apps/web/components/service-clients/service-client-ops.tsx` uses owner read routes for clients, certificates, topology/watchlist sync, Forensics processor and AI config. These source references locate the UI; they do not prove current registry contents.

Output incident: a single raw UI-state tool output included the token-bearing redirect query. Query values are omitted from all saved artifacts and final response. Raw state variable cleared; no cookie/certificate/key file export or token reuse. No session revocation attempted. Do not claim no credential exposure in tool output.
