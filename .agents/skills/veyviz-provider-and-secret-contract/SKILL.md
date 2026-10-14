---
name: veyviz-provider-and-secret-contract
description: Integrate or validate Veyviz service clients, vendor ingest, SMTP, WhatsApp, webhooks, Forensics, GCS, and secret-backed provider credentials. Use when adding a provider, webhook, secret reference, mTLS client, external worker, delivery channel, or vendor contract.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Provider And Secret Contract

Make provider wiring reproducible, tenant-scoped, observable, and safe to rotate.

## Define Before Implementation

Record provider owner, tenant scope, runtime caller, secret owner, Secret Manager reference, mounted filename, environment variable, IAM accessor, rotation procedure, allowed hosts, retry policy, delivery proof, and bounded canary budget.

## Rules

- Keep operator-owned passwords and API keys in Secret Manager. Let Terraform generate only explicitly generated infrastructure credentials.
- Never store or print secret values, signed URLs, raw recipients, raw provider responses, Redis URLs, or private keys.
- Treat secret reference, CSI object, mounted path, environment variable, workload identity accessor, caller code, and target guard as one contract.
- Require tenant-scoped service-client SANs, active-certificate status, least-privilege permissions, and canonical tenant/camera bindings.
- Validate webhook domain subscriptions. Reject incompatible event domains instead of silently accepting them.
- Record compact delivery evidence with masked recipients, provider IDs, status, retry/dead state, and retention policy.

## Proof

Run a non-sending authentication preflight where possible. For an approved live canary, capture only status, timestamp, tenant, masked recipient, and provider/request ID. Distinguish not configured, signature rejection, authorization failure, provider rejection, and transport failure.

## Stop Conditions

Stop when a receiver is unconfigured, an external team has not supplied a required stable identity, or live credentials are unavailable. Emit an exact owner/action blocker instead of fabricating evidence.
