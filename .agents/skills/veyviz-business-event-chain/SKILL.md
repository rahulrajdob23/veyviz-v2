---
name: veyviz-business-event-chain
description: Implement or validate Veyviz Drawing, AI-rule, Alert, Analytics, Operations Ledger, LPR, Watchlist, Report, and Forensics business chains. Use when a feature creates, transforms, audits, summarizes, or presents a business event.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Business Event Chain

Prove the business outcome across every intended product surface.

## Model The Event

Define tenant-scoped source event, public correlation ID, canonical camera/agent/floor/zone, calibration/rule version, actor, timestamp, evidence, idempotency key, and business outcome.

## Rules

- Alert taxonomy labels an incident; drawing criteria and business rules decide whether it exists; Ledger records audit-grade decisions. Do not collapse these roles.
- Use public source IDs across Alerts, delivery jobs, Watchlist matches, reports, and provider correlation. Do not substitute persistence IDs.
- Persist replay, dedupe, dead-letter, retry, and decision history where the event is audit-critical.
- Mark dwell as `dwell not measurable` when input lacks duration or stable track timing.
- Link Watchlist matches to a stable person ID and, when derived from an alert, to the original alert and media evidence.
- Preserve LPR policy actions separately from visit decisions.

## Required Proof

Prove only chains touched by the change using current-path events:

- Drawing publish -> AI readiness -> event -> alert -> analytics -> Ledger -> report.
- LPR recognition -> policy -> visit decision -> Ledger -> report/export.
- Watchlist person -> match history -> alert evidence/media.
- Forensics job -> callback -> result -> audit.

For every proof, verify tenant-negative behavior, duplicates, failure/dead-letter handling, and browser readback where user-facing.
