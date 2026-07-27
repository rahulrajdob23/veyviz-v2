repo: accumenbridge/veyviz-mobile-app-v1
branch: codex/product-readiness-integration

## Last sync

date: 2026-07-26T00:00:00Z
note: Repo associated as the source for the current mobile app we are replacing. Design-to-backend wiring note received (analytics intention, feature→contract map, biometric-is-local, canonical camera scope, Kahneman/Tversky presentation safeguards). No repo source imported yet — reading on demand per instructions.

### Updated in this project

- App-wide Analytics/Insights entry (chart icon by Filter) opening a global Insights overlay.
- Alerts taxonomy (Operational/Suspicious + severity), LNPR "Plates" tab, tenant/site model.

## Screen map

| Project screen (Veyviz Mobile v2.dc.html)                 | Repo source to reconcile against                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Auth: discovery / password / fingerprint enroll + unlock  | mobile auth config, login/refresh/logout; expo-local-authentication + secure-store                             |
| Portfolio Home (site dropdown, attention, metrics, sites) | Dashboard response + additive portfolio contract (above-site scope)                                            |
| Live grid / Fullscreen / Camera detail                    | Live cameras, sessions, preview tickets, leases, WHEP proxy (one shared lifecycle)                             |
| Alerts list / detail / evidence                           | Alert list+aggregate, detail+acknowledge, protected preview/clip routes                                        |
| Recordings                                                | list/detail/thumbnail/protected clip (use cameraResourceId, not cameraId)                                      |
| Plates (LNPR)                                             | visits/search/detail/history/triage                                                                            |
| Insights (global overlay)                                 | GET /api/mobile/v1/analytics (analytics.kpis.read); portfolio/region/watchlist = additive contracts            |
| Notifications / Reports / Settings                        | list/read/read-all/resolve/device-register; report-job contract (additive); account prefs + local device prefs |
