---
name: veyviz-tenant-identity-contract
description: Design, review, or validate Veyviz tenant isolation, canonical camera identity, device and service-client enrollment, mTLS, scoped tokens, and shared-user workspace behavior. Use for any API, ingest, connector, topology, camera, watchlist, LPR, or media change carrying tenant identity.
---

# Veyviz Tenant Identity Contract

Protect tenant authority and canonical identity at every boundary.

## Read First

Read the current vendor ingest specification, service-client guide, topology identity source, applicable RCA entries, and tenant isolation tools before changing a contract.

## Rules

- Carry authoritative `tenantId` in every API request, command envelope, durable event, query, log context, and provider call.
- Prefer canonical topology camera identity. Accept a short camera ID only with the valid floor/agent context required by the current contract.
- Normalize valid migration inputs once, then store and expose canonical IDs plus source IDs for provenance.
- Reject missing or conflicting tenant, agent, camera, and floor context with explicit `400`, `403`, or `404`; never vague "unregistered" states.
- Treat service-client certificate SAN, active-certificate lookup, scoped token, receiving guard, NetworkPolicy port, and IAM secret accessor as one deployable contract.
- Preserve shared-user tenant discovery while denying access to unassigned tenant data.

## Required Checks

1. Prove valid canonical identity succeeds.
2. Prove allowed short-ID migration form succeeds only with context.
3. Prove wrong tenant, missing context, revoked certificate, wrong scope, and unknown camera fail safely.
4. Prove the UI uses registered tenant/camera names without losing provenance.
5. Run tenant-negative tests for every tenant-facing change.

## Completion Report

Report source of truth, accepted/rejected payload shapes, owner services, focused tests, deployed proof, and external actions.
