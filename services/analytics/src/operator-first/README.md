# R1A exact crossing owner core

This directory implements an internal, reusable Mongo-backed owner core for FIX-D03/FIX-D08. It is deliberately **not registered** in a Nest module, route, Redis worker or legacy writer. No existing reader or daily/camera reset is changed. This is not complete R1A activation.

## Acceptance and identity

An authenticated adapter must supply the tenant, publisher, active producer generation, allowed contract versions and exact camera/boundary assignment. None of that authority may be derived from the request body. The core rejects mismatches before persistence. `eventFamily: crossing` and the input types here are internal names awaiting provider-contract integration, not a published supplier agreement.

Every accepted delta has a deterministic Mongo `_id`: SHA-256 of a JSON array containing the internal format, tenant, publisher, producer generation, contract version, event family and source event ID. Canonical content appends the camera, boundary, normalized UTC observation instant, entry delta and exit delta in that fixed order. Changing camera or boundary under the same identity conflicts even when the writer is now authorized for that assignment; it cannot create another counted event. UTF-8 strings are retained exactly; field order and separators cannot cause identity collisions. The stored canonical content and its SHA-256 digest must both match on replay.

The internal layout is `operator-first.exact-crossing.v2`, correcting the unregistered v1 draft before customer use. This is not a migration of existing data: v1 records and receipts are incompatible, no customer v1 records were written by this slice, and no mixed-version reader or migration is supplied. Provider review and the activation gate still apply.

All identifiers reject unpaired UTF-16 surrogates before hashing or BSON serialization. Valid Unicode pairs are retained, preventing a malformed string from being sealed one way but stored as a replacement character.

One majority+journal acknowledged immutable insert is the acceptance boundary. There is no independently updated counter or rollup to double count on partial failure. Duplicate insert returns the original receipt only after a primary/majority read confirms the original content. A failed/ambiguous write returns a retryable error and no receipt; a later retry may confirm an already committed event. Changed content under the same identity is a conflict. No method updates or deletes accepted records.

An adapter must stop/reject retired publishers and refresh generation authority when assignments change. This core checks the authenticated snapshot it is passed; it does not implement configuration distribution, cross-process fencing leases, consumer partitioning or provider local-delete receipts.

## Reads and totals

Readers require a tenant and explicit authorized camera/boundary pairs. Requested pairs must be a subset, not a Cartesian product of independently allowed lists. Ranges are UTC `[fromInclusive,toExclusive)`; the site business-day owner supplies those bounds. Listing orders by observation instant and ledger ID, with a cursor bound to tenant, exact requested assignments and range. Cursor data never supplies authorization. Pagination is ordered, not a frozen report snapshot: a new late insertion behind a previously returned cursor belongs to a later refreshed read. Snapshot/frozen-report semantics remain integration work.

Totals query only the immutable accepted ledger and refuse ranges exceeding the caller's event bound. Deltas are stored as BSON int64 and summed as Decimal128; results outside JavaScript's safe integer range are refused rather than rounded. Empty permitted ranges return exact accepted-ledger zero, which does **not** claim the provider was complete or a mall was empty. No occupancy estimate or source-completeness assertion is made.

All identity/range/page/assignment/query-time/event-count bounds are required from the caller. Test values are fixture choices, not default service limits or capacity promises. `ensureQueryIndex` is an explicit separately authorized migration operation; acceptance uses Mongo's built-in unique `_id` index. No TTL or retention policy is silently installed.

## Verification

The unit suite uses an explicitly labelled collection double. It covers the source fixture, first delta, whole replay, concurrent duplicate calls, changed content, lost responses, failed majority readback, generation/version fencing, malformed inputs, tenant/camera/boundary scope, bounded ranges, stable order and overflow. It does not prove actual Mongo durability or replica recovery.

The original `CROSSING_1000_DELIVERIES.json` is copied unchanged to `fixtures/crossing-1000-deliveries.json`, SHA-256 `652e7a6f4ef95323ce804d33208f42c9b761a661a4ac9ad70222c2e4ae7fb652`. Its 1000 deliveries, 950 distinct source IDs and 600/350 split are source-package fixture choices.

Run the focused suite from `services/analytics` (direct Node invocation also works when the Windows pnpm command shim is unavailable):

```powershell
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/operator-first/exact-crossing-ledger.spec.ts src/operator-first/exact-crossing-ledger.mongo.spec.ts
```

The actual Mongo suite is skipped unless `OPERATOR_FIRST_TEST_MONGO_URI` explicitly names a loopback Mongo instance. It creates a uniquely named `operator_first_exact_test_<random>` database, then drops only that database. It tests actual unique insertion, BSON sums, replay/conflict and ordered pagination. It does not run a replica kill/restart, remote load or supplier certification. A skipped suite is not a pass for those obligations.

On rebased source `6a965e8278591f53155a5ae280f3c8db3b07146d`, all **52 unit tests and one actual Mongo test passed** using the official SHA-256-verified Windows MongoDB Community **8.0.29** ZIP. A separate opt-in artifact harness also passed an abrupt task-process restart against the same isolated data path: 500 majority+journal accepted facts and the original receipt survived, then full delivery and whole replay yielded 950 events, 600 entries and 350 exits; wrong-tenant reads and writes were denied. This single-member process recovery test does not prove replica failover, consumer pending recovery or capacity. The task helper was stopped and its loopback port verified closed. Commands, hashes, results and reproduction instructions are in `artifacts/operator-first/local-mongo/README.md` and this directory's `VALIDATION.json`.

## Remaining activation gates

- Register the new collection, retention/hold/query-expiry and purge participation through the data-authority steward before any service writes customer data. No retention is an activation blocker, not an instruction to retain forever.
- Lock the provider's full stable identity, replay, generation and exact-delta contract. Transport IDs must not stand in for source IDs.
- Integrate authenticated writer/read adapters and the site policy/fact contracts. Bind producer authority to current owner configuration and prove rollover behavior without changing accepted facts.
- Extend the local single-member majority+journal and process-restart proof to the required multi-member failure/recovery behavior, then configure bounded consumer admission, pending recovery and Redis trimming for the actual deployed version. No partition/capacity promise is supplied by this core.
- Complete D04/D05 paired reader/report migration and DEC-27/28 cutover approval before disabling harmful legacy resets or switching customer reads. Keep existing P0 closed and checkout held.
- Run the required source, staging, provider and UI/design gates before calling R1A complete.

Rollback of this unregistered slice is the directory's commit. Once integrated, never delete exact facts or reintroduce sampled-history claims as a rollback shortcut.
