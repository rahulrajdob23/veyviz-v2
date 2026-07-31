# Veyviz Mobile v2 — Product Context

## What Veyviz is (15 lines)

Veyviz is a multi-tenant video-intelligence and remote-visibility platform. It connects to
CCTV/NVR feeds, live streams, alerting, recordings, license-plate recognition (LNPR),
watchlists, occupancy and operational analytics, notifications, and reports. The mobile app
is **not** a CCTV viewer for engineers — it is a calm command center that lets an owner or
operator understand, from anywhere, what is happening across the places they own, invest in,
or are responsible for. It must serve a homeowner with two properties **and** a business owner
with retail shops, a warehouse, restaurants, a construction site and multiple regions, from the
same app, using **progressive complexity** rather than two products. The primary user has money
tied up in sites they cannot physically watch. Within seconds the app must answer: _is everything
safe?_, _what needs my attention now?_, _what changed?_, _which site is unusual?_, _can I verify
it with live/evidence?_, _where do I act next?_ It speaks in owner language, never SOC jargon.
Capabilities are site- and role-dependent; anything unsupported is **hidden**, never shown as a
dead disabled control. This redesign is Android-first (React Native / Expo), built new from first
principles, and does **not** reuse the current app's screens, layout, or visual language.

## Who it is for (design personas → fixtures)

- **Home user** — 2 properties, family/staff/entrances/vehicles. Emphasis: safety, simple live, recent events. Avoids enterprise terms.
- **Business owner** — portfolio of businesses/regions/sites. Emphasis: what needs attention, unusual activity, camera availability, evidence, reports.
- **Operator / security manager** — denser alert lists, acknowledgement, exact filters, watchlist, recordings. Same visual product, higher density + more actions (role-aware).

## Core promise

A premium, banking/travel/smart-home-grade feel: informed, in control, reassured, fast to act,
confident the information is truthful. It must **not** look like a developer dashboard, server
console, compressed web app, generic admin template, or CCTV installer tool.

## Truthfulness rules (state honesty)

- unknown ≠ zero · missing diagnostics ≠ degraded · service failure ≠ "no data"
- truncated list ≠ the total · offscreen live preview = **paused**, not offline
- provider submission ≠ delivery · raw ID ≠ a name
- No fake capture sequences, no fabricated timelines, no fabricated metrics.

## Implementation boundary

Frontend / screen design only. No backend, DB, Web app, Helm, Terraform, MediaMTX, signaling,
transcoding, or production config changes. Existing typed domain contracts are used only to know
what information each screen needs. Where a contract lacks a field the design needs, it is
documented as a **missing design input** and satisfied with an isolated design fixture.

> This design environment produces high-fidelity HTML/prototype artifacts. In the app repo the
> same design lands under `apps/mobile-next/src/redesign-v2/` behind
> `EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2`, on preview package `ai.veyviz.mobile.next.preview`.
