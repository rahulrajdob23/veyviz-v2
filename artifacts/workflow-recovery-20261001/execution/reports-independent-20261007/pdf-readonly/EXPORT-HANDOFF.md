# Exact W06 export admission — 2026-10-07

**Stopped before Mongo connection on fresh memory gate. No queries, bytes, snapshot or metadata read from database.**

Parent authorized one existing native local Mongo client and two exact selectors, with50MiB client/128MiB heap limits and immediate stop for active C08 memory impact. Export script uses bundled Node with64MiB old-space cap, installed Mongo SDK, existing W06 native loopback URI, direct connection, pool1, no read retry, bounded3s query timeouts and finally closure. Client RSS increment measured against pre-SDK process; total process RSS separately recorded.

Actual gate result in `export-receipt.json`:

- `failure: memory_gate`; query list empty; no MongoClient created or connection attempted because gate precedes creation.
- Free memory2254MiB below active workflow2300MiB floor. Earlier transient measurements2528/2363 were not reused as admission.
- Mongo SDK incremental RSS24MiB; total process RSS56MiB; heap13MiB. Process exited1 and returned; no remaining client or worker.
- No output PDF/snapshot/owner metadata written. No services started, runtime/auth/data mutation, report generation, provider call or staging action.

Exact artifact and offline/native selectors remain in `RESULT.md`. Do not repeat this attempt or reconnect while C08 lease remains active; parent must provide fresh safe admission or archived bytes. PDF pages/text/tags/language/glyphs/clipping and frozen snapshot reconciliation remain uninspected. The retained renderer is PDFKit, not candidate Chromium. No acceptance change.
