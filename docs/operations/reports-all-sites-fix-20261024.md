# All-authorized-sites Reports repair — 24 October 2026

The focused defect is fixed, deployed to staging207 and browser-tested. This does not close the broader Reports acceptance programme.

## Confirmed causes and correction

1. Manual requests without a site inherited the scheduler's `REPORT_SITE=entire-mall`. Realmtesting's summary selected that foreign-to-tenant site; generation failed. Manual summary/template/run entrypoints now default to `all`; scheduler configuration is unchanged.
2. Aggregate reports could generate a PDF without freezing trusted camera authority. Artifact/history readers correctly refused those records. Fresh aggregate generation now obtains the complete tenant-owned site/camera inventory, preserves actual camera site IDs, and freezes a distinct read-only aggregate authority. Every frozen canonical camera must still be currently authorized to the reader. Existing single-site email authority remains unchanged; old untrusted aggregate records cannot acquire authority retroactively.
3. The first aggregate-inventory implementation incorrectly required literal site status `active`. Actual realmtesting `/web-api/sites` returned the existing site without status. Deployed Topology's model makes status optional; both internal and authenticated Sites list paths use the same projection, and its activity guard accepts legacy missing status. Reports now accepts missing/active owner status and rejects explicit archived/null/empty/unknown states. No stored status, permission or Topology change was needed.

Downloadable aggregate incidents, buckets and identity evidence use the verified camera alias union. Existing internal historical projection reads retain removed-camera facts: the original historical test remains unchanged. This distinction is internal, not a client-controlled permission flag.

All tenant, canonical-camera, duplicate/ambiguous alias, bounded enumeration, frozen window/run binding and current-reader checks remain enforced. Inventory truncation and unverifiable authority fail closed.

## Source and Cloud qualification

Authoritative code is in `E:/vw/veyviz-mobile-app-v2`, branch `codex/reports-all-sites-20261024`; core correction commits `88ea842bc`, `0aa0cca1a`, `1e9e9b5f9`, `2219ee95a`. The separate image source `50ba929f77c2f3118b78cbb1584e09bb2b9144be` contains only this repair over the actual deployed Reports source; unrelated held label changes are excluded.

- Final checks `44dd4387-1d00-4dd0-a570-23a1d14786ff` / asia-south1: seven suites, 221/221 assertions, plus three owner-scope Node cases, zero skips/todo/failures. Includes full aggregate freeze with the real legacy status shape, own/foreign/current-subset artifact rules, delivery exclusion, canonical inventory, legacy and owner incident scope, historical compatibility, printer/snapshot/domain regressions.
- Final image `f38e5330-ead6-4cda-b314-07a3cfcb17d5` / asia-south1: SUCCESS, digest `sha256:76ed2e031c30ed08379937e074e0cce9bad64e051af81593bc199f0bbf8f1aa0`.
- Exact control capsule qualification `986900fb-4cbf-4047-aa4d-1e0db502e9cb`: 132 Python + 506 Node cases. Complete operator preparer and drawing-module dependency closure is retained; subsequent application corrections do not alter those controls. Canonical releases also enforce their required helper qualification before effects.
- Failed `310defce` remains retained: two new test-code mistakes and a genuine historical-camera behavior conflict. Astra reviewed the conflict; code preserves the original historical oracle and adds scoped counterparts. Corrected `8f461650` passed 221+3. No failed check was relabeled as passing.

## Deployment and original evidence

Reports-only canonical entrypoint: `tools/deploy/invoke-veyviz-staging-deploy.ps1`, project/namespace/release `veyviz-staging`. Two Reports container image slots are updated together. Original 30-minute Helm wait/rollback, full current baseline/render/chart/hook guards and no-send controls remain intact. No infrastructure inputs changed.

- Revision205: canonical `8bf97f0b-159f-483f-b756-c8ee99c85dd0` / global SUCCESS; actual summary/run201, original aggregate PDF404. This was partial, not accepted.
- Revision206: canonical `5b95d634-c11a-49b5-afc5-21b0ae5013c4` / global SUCCESS, one Helm effect. Independent capture `aff306de-edeb-41bf-ac0d-5c232e6f2321` and SLO `60b9388c-5e56-40db-b0f0-12b15bf71ebc` SUCCESS5/5. Actual summary503 exposed the legitimate missing-status input; no completion claimed.
- Revision207: canonical `6681b858-9841-480a-abf7-f6f73d268d27` / global SUCCESS, exactlyone actual Helm upgrade. Both Reports slots run the final76ed2e03 digest. Independent capture `f1570190-83f5-422b-a8e7-33bad8e264fb` and runtime smoke `49d33d21-95f6-4cc1-ac69-52da8308f101` / asia-south1 SUCCESS; runtime5/5.

## Actual staging acceptance

Fresh authenticated realmtesting browser session; `All authorized sites`; email disabled. New saved run `RPT-realmtesti-IDEM-6b245ac3a8648a422594804e`:

| Assertion | Actual result |
|---|---|
| Omitted-site summary and generation | Both201, site `all`; UI says report ready |
| Saved history |200, new aggregate listed |
| Saved preview |200, same run and frozen window; tenant realmtesting, actual site setup-proof-20261022, canonical camera setup-floor-20261022-setup-cam-01 matched against independent200 Camera Registry response |
| Original PDF |200 application/pdf; actual downloaded706421bytes, `%PDF-`; SHA256 `ead989c2c43db4ae0ed1af3488afa6efaf32c4b0ab246fa3213b3577477f4cfe` matches saved history version/size |
| Check PDF access |201; same original hash and size; UI says available to open |
| Existing single-site PDF |200; original b8f139da report retained |
| Known gated-community PDF under realmtesting session |404, paired with own aggregate200 in the same session |
| Known foreign site aluva-ekm |403 |
| Old205 aggregate without trusted authority |404 remains; no retroactive grant |

Independent final207 comparison preserves all36 controller UIDs,36 service accounts,48 network policies,35 CSI classes and all4 ACL data entries. Only Reports image slots and the Reports digest Helm value changed. Full rendered manifest after only those image normalizations, hooks and chart semantics matched206; only generated runtime-status reconciliation timestamps changed. No further deployment or Cloud job remains running for this focused repair.

[Sanitized source/runtime/browser receipt](reports-all-sites-fix-20261024.actual.json). Original PDF, screenshots and sanitized browser observations are retained privately at `gs://veyviz-staging-release-evidence/reports-all-sites-20261024/final207-browser/` and the local task artifact folder.

Private source bindings, complete build receipts, retained failed cases, generation-bound immutable capsules, independent runtime snapshots and browser evidence are in `artifacts/reports-all-sites-20261024/`, especially `authority-fix/`. Originals remain in their recorded task and release-evidence GCS prefixes. Credentials, session tokens and signed download URLs are excluded from this document and Git evidence.

## Preservation and limits

Revision206 independently preserved all36 controller UIDs,36 service accounts,48 network policies,35 CSI classes and ACL bytes; only Reports images changed. Full manifest after only Reports-image normalization, Helm values, hooks and chart semantics matched. Generated runtime status timestamps changed normally. Earlier204→205 generated ACL changes predated that rollout; they were never restored or attributed to this repair.

All thirteen peer-policy changes remain reverted (`f78a9b5ff` ancestor, removed policy modules absent), and HD fix `dc5a3b7a5` is retained. Connector bundle and mobile worktree are outside this repair. No email, grant, DNS, traffic or secret-payload effect is authorized or performed here.

This is a focused Reports defect repair, not completion of the Reports families or all133 acceptance families. No new broad browser matrix or accessibility claim. Aggregate inventory remains bounded to1–500 current canonical cameras; archived/unverifiable scopes remain denied. A narrow redeploy/rollback must use this same Reports-only route with a fresh actual baseline and the preceding qualified Reports digest; do not roll back unrelated images or configuration.

The tested report honestly displays partial/unavailable owner-source sections; source completeness is not certified here. The existing generic aggregate history label remains; unrelated held label work was deliberately not released. Earlier untrusted aggregate PDFs must be regenerated.
