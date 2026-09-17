# FIX-D06 — Make the data ownership register agree with every running service

## Binding wrapper: current owner order
Release R1A. Source pack D06 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1A -> FIX-D06
     -> original 8 implementation jobs / 6 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: contracts, identity. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Make the data ownership register agree with every running service


## 1. What this work means

The repository has a central list meant to say which service owns which permanent database and collections. Several active services contradict it: IAM and Integration Hub have active Mongo databases that are absent from the list, while Legal is listed as PostgreSQL but its service configuration defaults to Mongo. This prevents a reliable answer to “who owns this data?”

**Intended scope of this pack:** Use one canonical registry to generate startup configuration and runbook inventory. No unapproved database provider migration is authorized by this pack.

## 2. Concrete product example

An operator prepares a backup, tenant deletion, access policy, or migration from the ownership catalogue. The catalogue tells them Legal is in PostgreSQL, while the service starts with a Mongo default. The operator can back up, encrypt, delete, or grant access to the wrong place.

**Author-derived concrete fixture:** use 100 legal-acceptance records in an isolated test. A backup/purge inventory must name their actual approved owner and location; 100 is test size, not a source requirement.

## 3. What the customer sees

Usually nothing immediately. The failure appears later as missing data after a recovery, data surviving a deletion request, an outage during migration, or an audit that cannot prove where customer data lives.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

The relevant information is control data, not a customer event. It should be one canonical registry row per service, for example:

```json
{
  "service": "legal",
  "provider": "postgresql",
  "logicalDatabase": "veyviz_legal",
  "ownedCollectionsOrTables": ["legalDocuments", "legalAcceptances"],
  "runtimeConfigContract": "LEGAL_DB_URL_FILE",
  "owner": "Legal"
}
```

At present the central map and the active configuration do not agree on this row.

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 356–410

## P1-6 — the declared database ownership map disagrees with active service configuration

### Plain statement

The repository has a central list meant to say which service owns which permanent database and collections. Several active services contradict it: IAM and Integration Hub have active Mongo databases that are absent from the list, while Legal is listed as PostgreSQL but its service configuration defaults to Mongo. This prevents a reliable answer to “who owns this data?”

### Concrete example

An operator prepares a backup, tenant deletion, access policy, or migration from the ownership catalogue. The catalogue tells them Legal is in PostgreSQL, while the service starts with a Mongo default. The operator can back up, encrypt, delete, or grant access to the wrong place.

### What a user could see

Usually nothing immediately. The failure appears later as missing data after a recovery, data surviving a deletion request, an outage during migration, or an audit that cannot prove where customer data lives.

### Data currently stored

The relevant information is control data, not a customer event. It should be one canonical registry row per service, for example:

```json
{
  "service": "legal",
  "provider": "postgresql",
  "logicalDatabase": "veyviz_legal",
  "ownedCollectionsOrTables": ["legalDocuments", "legalAcceptances"],
  "runtimeConfigContract": "LEGAL_DB_URL_FILE",
  "owner": "Legal"
}
```

At present the central map and the active configuration do not agree on this row.

### Source proof

- The ownership registry assigns Legal to PostgreSQL in [`libs/data-authority/src/database-authority.ts`](../../libs/data-authority/src/database-authority.ts#L312).
- Legal’s runtime Mongo module defaults to `veyviz_legal` in [`services/legal/src/config/mongo.module.ts`](../../services/legal/src/config/mongo.module.ts#L43).
- IAM defaults to `veyviz_iam` in [`services/iam/src/config/mongo.module.ts`](../../services/iam/src/config/mongo.module.ts#L45), but is absent from the registry.
- Integration Hub enforces `veyviz_integration_hub` as its authority in [`services/integration-hub/src/config/mongo.module.ts`](../../services/integration-hub/src/config/mongo.module.ts#L42), but is absent from the registry.

### Required correction

1. Choose one canonical registry and generate service startup configuration and runbook inventory from it; do not maintain parallel hand-written truths.
2. Add every active persistent service, including IAM and Integration Hub.
3. Resolve Legal’s provider decision before any further migration work. A service must not have PostgreSQL in the authority registry and Mongo as its default runtime data store.
4. Enforce build-time and startup checks: a service must refuse to start if its configured provider/database does not match its registry entry.
5. Add owner, data classification, retention, backup/restore procedure, deletion participant, and permitted reader contracts for every data store.

### Acceptance checks

- CI compares all service database modules to the canonical registry and fails on additions, omissions, provider mismatch, or database-name mismatch.
- A deployment manifest test proves each service receives only its own credential reference.
- A tenant purge dry-run produces one complete participant list from the same registry and records an outcome per participant.

**Owner:** Platform architecture / data governance, with every persistent-service owner accountable for their row.

---
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D06. **Original requirement:** P1-6. Numbering follows the source organization, not execution order.

**Source priority:** P1 — source-defined risk to enterprise operation, audit, migration and scale.

**Responsible team:** Platform architecture/data governance; every persistent-service owner is accountable for its registry row.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Recheck libs/data-authority/src/database-authority.ts; services/legal/src/config/mongo.module.ts; services/iam/src/config/mongo.module.ts; services/integration-hub/src/config/mongo.module.ts. Enumerate all active persistent services, deployed config references, backup/restore inventory and purge participants; do not stop at the three named examples.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D06-T01. Inventory declared versus actual ownership

- [ ] For every persistent service compare provider, logical database, owned collections/tables and runtime configuration. Record missing rows, duplicated authorities and mismatches.

### D06-T02. Resolve Legal before migration

- [ ] Obtain the owner decision for Legal’s provider. The source says the registry names PostgreSQL while runtime defaults to Mongo; it does not authorize choosing either or automatically migrating existing legal data.

### D06-T03. Complete canonical entries

- [ ] Include IAM/veyviz_iam and Integration Hub/veyviz_integration_hub and every other active persistent service found. Retain owner, classification, retention, backup/restore procedure, deletion participant and permitted reader contracts.

### D06-T04. Generate rather than hand-copy

- [ ] Generate service startup configuration and operator inventory from the chosen registry. Remove parallel handwritten truths under controlled migration.

### D06-T05. Refuse mismatch at build/startup

- [ ] Add checks for omission/addition, provider and database-name mismatch. Service startup refuses a mismatched configuration rather than reporting healthy against the wrong authority.

### D06-T06. Isolate credential references

- [ ] Validate that each deployment receives only its own allowed credential references. Test references, not secret values; this task does not authorize secret changes or rotation.

### D06-T07. Generate complete deletion participation

- [ ] Produce the customer-purge dry-run participant list from the same registry and record a result per participant. Coordinate holds/retention with E11.

### D06-T08. Update operational evidence

- [ ] Provide owner acknowledgments and generated backup/restore/migration/runbook inventory. Document actual environment verification separately from source-only checks.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D06-V01 | Registry coverage | A newly added persistent service without a registry row fails the build check; IAM and Integration Hub are no longer absent. |
| D06-V02 | Provider/database mismatch | Legal’s chosen provider/database matches both generated startup and registry. Deliberate mismatch fails build and startup. |
| D06-V03 | Credential isolation | Deployment-manifest tests prove each service receives only its own approved credential references. |
| D06-V04 | Purge dry run | One complete generated participant list with per-owner outcome exists; an omitted required owner cannot yield false overall success. |
| D06-V05 | Generated inventory | Changing a registry row consistently updates startup/runbook inventory without an independent handwritten divergence. |
| D06-V06 | Safety | No secret payload, real provider migration or destructive purge runs merely because registry checks were requested. |


## 9. Decisions that must not be guessed

### DEC-16 — Canonical ownership, Legal provider and actual service interfaces

**Source gap/tension:** DATA names Legal provider conflict and missing IAM/Integration Hub rows; the final provider decision and full runtime inventory must be measured/approved.

**Decision required:** Choose canonical registry/provider decision and actual snapshot/acceptance owners. Do not migrate Legal data or update secrets merely to make a checker pass.

**Source:** DATA P1-6,Leadership2; EDGE final instruction

**Status:** Not decided by this package.

### DEC-19 — Capacity, retention-backed replay and operating limits

**Source gap/tension:** Cameras2000, flush 500 ms and history 30 days describe examples/current behavior, not a chosen future service target.

**Decision required:** Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

**Source:** DATA P1-8 and Leadership3–4

**Status:** Not decided by this package.

### DEC-26 — Live environment authorization, supplier evidence and missing underlying references

**Source gap/tension:** The handoff explicitly authorizes no deployment/cloud/vendor activation. It summarizes an external contract’s sections/appendices without supplying that full external contract or edge code.

**Decision required:** Name the selected repo/environment and explicitly allowed tests/mutations. Obtain vendor outbox/masking/delete/restart/corruption proof and any needed full appendix. Never represent local mocks or source coverage as vendor/runtime certification.

**Source:** EDGE Status,§11,§12; DATA Scope/Release gates

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- Engineering leadership Legal/provider and canonical-registry decision
- All persistent-service owner declarations
- E11: retention/classification/deletion responsibilities
- E12: migration/deletion approval

**Parallel work:** Registry discovery can run early alongside product work. A single shared-registry owner controls edits; individual service owners provide rows/tests in separate files after the contract is fixed.

## 11. Deliverables and handback

- [ ] Canonical complete ownership register
- [ ] Generated startup/operator inventory
- [ ] Build/startup drift checks
- [ ] Credential-reference tests
- [ ] Per-owner purge dry-run participant report

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

No database/provider migration occurs without an approved separate plan. Rollback registry/config together to a matching verified state; never make a mismatch pass to avoid a failed startup.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T23-R02]
Vendor single PostgreSQL layout | Refuse literal implementation. Preserve safety semantics using Veyviz service ownership and approved data stores.

[DATA-L0642]
- Database registry CI proves every persistent service has one declared authority that matches runtime configuration.

[DATA-L0650]
2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry.
~~~~

</details>
