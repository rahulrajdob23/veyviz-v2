# W01 enabled-state cold tail

Missing enabled-state application **PASS 2**; exactly one separate read-only enabled cold **PASS 3**.

- Main: `W01-W04-enabled-main-2026-10-04T05-33-22.192Z-cea97c77-9966-4be9-a636-997dbfc9d8fa.json`.
- Cold: `W01-W04-enabled-cold-2026-10-04T05-33-43.915Z-ba10c32b-bc48-4da8-9d0b-fb7673a66687.json`.
- Retained creation/oracle failure: `W01-W04-enabled-main-2026-10-04T05-27-40.000Z-2456e2c1-131f-46d3-b746-da813880089a.json`.
- Exact read-only cause: `W01-W04-enabled-shape-diagnostic.json`; source qualification: `W01-W04-enabled-serializer-qualification.json`.

Same existing tenant, Mongo/PG databases and DPAPI-persisted native service certificate as the W04 fixture. One new owned profile `708d47f1-51c9-4cc3-84af-7e37f941cf72` was created once because the original W04 person was deleted. The first enabled run stopped before index application at a cross-transport full-hash oracle. Recovery reused that already created enabled profile; no second profile, certificate issuance, database or clone.

Actual native verified HTTPS snapshot and delta preserve identity, enabled status, thresholds, native timestamps, image identity/URL/bytes and alert-policy scope. Seven optional fields serialize as Mongo snapshot `null` versus stream absence: tags, lastSeenAt, notes, attachment.storage, meta.storageKey, meta.storageBucket and meta.embeddingId. The typed diagnostic records exactly those paths. Native source proves the different storage/JSON paths. Only a comparison copy qualifies these seven optional differences; the applied snapshot, persisted index and exact profile hash remain unmodified.

The actual fetched owned 68-byte PNG, full enabled profile, native revision and cursor were atomically applied to a NEW index file and reopened. The profile remains enabled. The independent cold process fetched a fresh native HTTPS enabled snapshot through the same certificate's current native purpose authority, required its FULL profile hash to equal the persisted active profile hash, checked the actual decoded PNG bytes/hash, revision, cursor and site scope, and observed an empty subsequent delta. No recognition/matching callback occurred.

Both successful processes closed their resources. Entire original six-collection graph and enabled owned five-collection graph remained unchanged during cold. The original W04 main/cold helpers, main receipt and original deleted-state index bytes were untouched. All 82 current source/dist pairs remained pinned. The owned graph now additionally retains the enabled W01 profile; this additive fixture does not retroactively change the earlier W04 checkpoint's observed deletion state.

No product edits, ledger/context changes, broker/MQTT transport, external storage, recognition accuracy, phone UI, deployment or external messaging claim. The owned inline PNG storage leaf, muted policy and native alert-policy site scope are explicit. Current admission before creation: host 1134 MiB and Docker VM available 5818 MiB, existing conditional gate, Node cap 128 MiB.
