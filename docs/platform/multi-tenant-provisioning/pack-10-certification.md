# Pack 10 — Integrated Certification and Gate Modernization

**Outcome:** the whole program is proven as a system — creation, suspension, deletion,
AI enablement, Redis publishing, support access — with fresh live evidence, and the
repo's own gates are upgraded so they certify the **dynamic**-tenant world instead of
the frozen four-tenant one.

**Depends on:** everything. Runs continuously from Phase 1, closes last.

## Why gate modernization is half this pack (verified)

- The tenant-isolation release gate pins a 26-row June worklist artifact
  (`check-tenant-isolation-worklist.mjs`), and its evidence gate plus
  `audit-tenant-isolation-boundary.mjs` read the **legacy `vevyiz-tenants` values
  file** with their own hardcoded tenant lists — the provisioning handbook itself
  flags this as a known gap (C12). A gate that names tenants in its own source cannot
  certify tenants created at runtime.
- The source gate is ~266 literal string assertions (C11). Each pack updates its rules
  in-change; this pack owns the sweep that verifies none was left stale and none went
  red-and-ignored.
- CI deliberately omits `deploy:readiness:static`, `check:forbidden-artifacts`,
  `check:domain-boundaries` (documented in `guardrails.yml:12-21`), and the
  product-proof scripts are wired to nothing (C15). The program's canaries must not
  join that list.

## Work items

### WI-1 — Catalog-driven gates

- Retarget the boundary audit and evidence gates to enumerate tenants from the tenancy
  catalog (via a rendered fixture for offline CI), not from hardcoded lists or legacy
  values files. The worklist artifact is re-baselined with the owner (it encodes a
  June closure rule that predates this program — a deliberate decision, not a drive-by
  edit).
- Add gate self-tests: for each retargeted rule, a mutation test that breaks the
  guarded property and asserts the gate goes red (the repo's own history shows
  string-gates fail open when code drifts).

### WI-2 — Persona and scope matrix

Close the acceptance gap the UI record left open: site-scoped and camera-scoped
personas across every module (the two skipped personas from the post-12Z acceptance,
plus scoped variants per module). Automated where the E2E suites reach; a manual
checklist with evidence capture where they don't. Extends
`docs/production-uat-regression-matrix.md`.

### WI-3 — Failure-injection suite for the saga

Every step of Pack 03's failure matrix as a repeatable staging job: kill the worker at
each step, kill Keycloak mid-realm-create, fail IAM insert, lag one catalog consumer,
fail the canary — each must resume or park exactly as specified, and the operation
timeline must tell the truth about what happened.

### WI-4 — Lifecycle drills as scheduled canaries

The Pack 06 suspend/reactivate/purge drills, the Pack 08 restart/forgery/revocation
drills, and the Pack 09 10-minute drill become scheduled staging jobs with results in
the Pack 02 portal. A drill that stops running is itself an alert.

### WI-5 — Cross-repo release manifest

One versioned manifest per release naming: this repo's commit + image digests, the
connector repo revision, the AI-runtime repo revision + its adapter contract version,
and the IaC revision. The AI-repo P0s from the owner's review (connector selection,
default credentials, network policy) are acceptance conditions recorded **against that
repo's line** in the manifest **[cross-repo]** — a release that pins an AI-runtime
revision without those fixes cannot mark `mode: managed` AI as GA.

### WI-6 — Fresh live verification

A new dated verification record (successor to the phase-12Z gate document) covering:
shared-cell tenant create/verify/suspend/delete, support access with audit correlation
end to end (portal command → policy-audit chain → customer-visible state), AI
enable/rotate/revoke, Redis publisher forge/restart/revoke, and the standing wrong-tenant
negative proofs — executed against staging, then against production only when the owner
lifts `NOT_READY`. No claim rides an old record.

## Verification

This pack **is** verification; its own exit is the dated record of WI-6 plus green
scheduled canaries for two consecutive weeks in staging.

## Added 2026-08-11 — the customer-facing operational surface (enterprise-readiness gaps)

Three things enterprise buyers ask for that lived nowhere in the plan:

1. **Status page** — a public, minimal "is Veyviz up" page fed by real probes (never
   hand-set), per-surface rows (app, ingest, live video, notifications). A health page that
   cannot go red is forbidden (RCA class 3); it must derive from the same checks that page
   the operator.
2. **Written SLA per plan tier** — uptime target, support response time (standard vs
   priority maps to the existing `supportTier` entitlement field), alert-delivery target.
   Numbers are the owner's; the pack ships the definitions and the measurement that proves
   or disproves them from existing telemetry.
3. **Incident + breach runbook** — who is told what and when, when a customer-visible
   incident or a suspected data/tenant-isolation breach occurs; ties to the existing
   policy-audit and operations-ledger records; includes the certificate-compromise path
   (device CA revocation already exists — the runbook makes it a procedure, not tribal
   knowledge).

Support ticketing/escalation tooling stays EXTERNAL (email/WhatsApp/whatever the owner
runs) — building a ticket system is out of scope; the JIT support-access flow (pack 05) is
the in-product half of support.
