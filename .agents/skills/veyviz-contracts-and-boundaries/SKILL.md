---
name: veyviz-contracts-and-boundaries
description: Keep Veyviz API Gateway, topology, identity, runtime configuration, legal, policy audit, analytics, LPR, Ledger, reports, and database ownership boundaries clean. Use for internal commands, service extraction, owner facades, persistence changes, or architectural remediation.
---

# Veyviz Contracts And Boundaries

Keep the gateway as an authenticated translator and keep domain decisions with their owners.

## Read First

Read the current boundary inventory, database authority document, relevant architecture RCA, and service contracts before moving code or data.

## Workflow

1. Identify the public route, gateway translation, domain owner, owner persistence, and downstream event consumers.
2. Keep API Gateway limited to authentication, tenant resolution, permission checks, validation, routing, and HTTP error translation.
3. Put business decisions, lifecycle state, retry rules, and durable records behind the domain owner or an explicit owner facade.
4. Use shared command constants and request/response schemas for high-risk internal calls. Preserve public routes unless a regression requires change.
5. Model both sides of a dependency: caller token, mount, DNS, egress, target ingress, exact port, protocol, and target guard.
6. Give each service explicit database authority and least privilege. Remove a fallback only after readback, rollback, and restore evidence.

## Required Checks

- Prove route stability, command schema compatibility, timeout/error mapping, and unauthorized denial.
- Render and test the complete caller-to-owner dependency graph from the deployed workload, not only one-hop connectivity.
- Prove no new cross-domain direct database access or gateway business-state expansion.
- For migrations, prove new-owner read/write, tenant isolation, rollback, and restore/readback.

## Stop Conditions

Stop and report a blocker when ownership is ambiguous, a shared fallback remains required, or a service split would change public behavior without compatibility proof.
