# Tenant isolation repair — staging revision 204

The audited tenant/site and client-lifetime weaknesses are repaired in the Hub. Web revision 203 and Topology revision 204 completed through the canonical staging wrapper. Actual account switching and known foreign-object denials were tested separately from deployment checks. This is bounded security evidence, not certification of every product route or acceptance family.

## What changed

- The signed tenant, subject and session handle define the browser data lifetime. Account changes remount protected providers and discard old loader, Report, Alert, offline and media state. Late work cannot populate another login's state.
- Browser API requests retain their initiating login identity. The BFF rejects a mismatch with the current signed cookie before forwarding protected requests. Locale handling shares that adapter; it cannot restore an old account's wrapper.
- Site selection requires fresh, authorized Sites or camera-registry membership. An unknown URL site stays blocked rather than becoming a fabricated selector option or an unfiltered request.
- Poster/WHEP caches, media sessions, socket tickets, singleton Alerts and saved-page state are partitioned by authenticated lifetime. Logout stops media and clears applicable client caches.
- Topology rejects a provided malformed internal authorization context before inventory/IAM access. Genuinely omitted context remains supported for trusted internal inventory callers. Human and machine authentication remain separate.

Source commits: `e142e902363d7089734b92a4ccdba0087857abe2`, `23f606ec4cd915fb28393ea9482f7bcb986b9653`; qualification-only correction `8ea9f41fd1cfa3bfd4f444e24300d12840cf6396`.

## Cloud and deployment evidence

| Evidence | Native Cloud Build | Result |
|---|---|---|
| Web image | `34b92e3f-9985-43a1-b38f-221aceefbab5` | SUCCESS; isolated source `54f69680782968da6747045231a627af04377cc0` |
| Existing Web media qualification | `42cc1db2-58a2-48ae-bcec-f4059bed5724` | SUCCESS; original three-suite recipe retained |
| Additional tenant-isolation checks | `3b058962-4358-48e7-b01f-f0394fb27aa3` | 34 suites, 255 passing assertions, zero tenant-isolation omissions |
| Topology image | `3239fd39-36ce-42e1-8cea-66981b6d61d9` | SUCCESS; isolated source `27fab2b7da8f9476ec64094f9cf52438f869b1ec` |
| Topology/IAM qualification | `ae57e836-8faa-4976-80a0-a03674773e40` | 171 Topology + 23 IAM assertions, five suites, zero skips |
| Final executor guards | `fbb619e1-895a-41a4-8e32-c8a7f1dbbd35` | 132 Python + 506 CJS cases, zero skips/effects |
| Web-only release | `b3a31555-ceae-464b-a15d-c2c8d5a2d5f1` / global | SUCCESS; revision 203; one Helm upgrade |
| Topology-only release | `d1fcb2a6-7adb-40fb-945a-abf6fe6f9c3b` / global | SUCCESS; revision 204; one Helm upgrade |
| Independent final capture | `48f8bb1b-4d73-4aab-babe-0e44dd927a8c` | SUCCESS; revision 204 / 36 controllers |
| Final runtime SLO | `2edfd1be-dce9-4053-8310-dddfb2c53af7` | SUCCESS; 5/5 checks |

The additional Web selection retains one explicitly approved, pre-existing omission: `taxonomy-draft-recovery.spec.tsx` / `retains a saved notification language and sends inherit without an explicit locale`. It is not a tenant-isolation pass.

The initial Topology qualification exposed an old IAM test-model defect: its fake matcher compared Mongo `$ne` objects as scalar values. Check-only child `99dcac38cbe3e40fb9c034781f103f15ce3448f0` corrects that single spec and adds an archived-site negative. Before testing, Cloud reconstructs the entire original image tree by restoring the one pinned old blob. All other source entries must match exactly. The successful runtime image was reused; no test-only image rebuild or general qualification bypass was introduced. The authoritative IAM matcher already supported `$ne`; newer unrelated IAM features were not copied into the isolated image source.

Final image digests:

- Web: `sha256:624635d398da29f16e2321bd9099b54b4d6e8b9454519e9453f601c9910c6d75`.
- Topology: `sha256:2439b8ee1b2db8adba169e4972fc97dc864052ad594e942329f5ea25fbd4289c`.

## Actual staging product results

Identities were verified from actual signed sessions, not just workspace labels. Evidence retains subject/session hashes, not raw session handles or tokens.

| Assertion | Actual result |
|---|---|
| Gated Community account opens its Reports | Own Aluva history returned 200 and its saved reports appeared. |
| Reported `Supermarket-UK` URL under Gated Community | Blocked; no fabricated selected option; no Live-camera request. Repeated successfully after final revision 204. |
| Explicit authorized-site recovery | Selecting Aluva restored the Live page. Five real SD videos decoded at 960×576 and advanced. |
| Shared-browser sign-out | Both test tabs reached login; the previously playing Live tab had zero video elements before the other account signed in. No claim about exact frame-level logout latency. |
| Switch to `realmtesting` | Different signed subject and session; exactly its own site and camera returned. Previous Gated Community reports/camera labels did not appear. |
| Previous Aluva URL under `realmtesting` | UI blocked with zero video elements. Direct known-site Live request returned 403; own `setup-proof-20261022` Live request returned 200. |
| Known Gated Community PDF under `realmtesting` | 404 problem JSON, no PDF or signed-media redirect. Its existence/authorized access were independently established. |
| Known Gated Community alert preview under `realmtesting` | 404 `Alert not found`, no image. Original owner subsequently rendered the same 320×252 image. |
| `realmtesting` own scoped report | UI run for `setup-proof-20261022`, email off, fresh key: 201; saved history appeared; artifact refresh succeeded; artifact GET returned 200 `application/pdf`. |
| Return to original account | Same original subject, new session handle; own Gated Community history restored, other tenant's report absent. |
| Reverse foreign-PDF denial | Original account requesting the newly created `realmtesting` PDF received 404. |
| Original owner's real PDF download | 1,142,656 bytes, `%PDF-` signature; SHA256 `eaff7bc4da2e414bdd534106801cbf2e943720724e5608b52d7cdcabc56be524`. |

Known records: Gated Community PDF `RPT-gatedcommu-20261020T162714-376-70c969a3-392f-4f86-8d70-b68d4430937a`, alert `f759c61c-127c-4baf-8168-097be9b4469a`; scoped control PDF `RPT-realmtesti-IDEM-b8f139da368b00074360f845`. The control report remains in its test tenant as evidence; no email was requested.

Browser receipts and screenshots: `artifacts/tenant-isolation-fix-20261024/browser/`. The original attempted CDP PDF-body extraction returned browser-viewer HTML; it is explicitly marked unproved and is not used as PDF-byte evidence. The genuine download above used the application's own file link.

## Preservation and reproducibility

Canonical entry point: `tools/deploy/invoke-veyviz-staging-deploy.ps1`. Each image-only release used a fresh full actual baseline, digest-qualified image/check receipts, immutable source/request generations and the existing lease/effect guards. Restore or redeploy only the affected image from a newly captured current baseline; do not replay the expired admissions or roll the whole release back over unrelated fixes.

Revision 203→204 changed only Topology's image. All 36 controller UIDs and other images, 36 ServiceAccounts, 48 NetworkPolicies, 35 SecretProviderClasses and four ACL byte hashes were preserved. Full manifests match after that one image normalization; hooks match exactly. Stored chart content matches, with Helm packaging timestamps explicitly excluded. The runtime-status ConfigMap changed only its four reconciliation timestamps. No DNS, traffic, secret payload, camera grant, connector-bundle or mobile-worktree change was made.

The cumulative thirteen-commit peer-policy revert `f78a9b5ff3f033c4798398957313a2d393efaad8` and HD correction `dc5a3b7a5` remain ancestors. Removed `viewer-delivery-policy` and `viewer-route-attempts` modules remain absent. This repair changes no Gateway, signaling, MQTT bridge, runtime controller or Helm product source relative to the pre-repair consolidated master.

Native originals and private release captures are retained under `artifacts/tenant-isolation-fix-20261024/release/` and their recorded staging release-evidence GCS locations. A sanitized derived preservation record accompanies this document; it is not a reconstructed qualification receipt.

## Open findings and coverage limits

- The first `realmtesting` **All authorized sites** Report run returned 500. Owner logs at `2026-10-24T10:02:51Z` say `Report generation failed: Site is not in tenant scope`. A fresh explicit-site run succeeded. The underlying all-sites owner-scope defect remains open; no foreign data was returned and no general Reports completion is claimed.
- Real switching covered two tenants and return to the same original principal with a new session. Same-tenant distinct-user switching and deliberately delayed in-flight browser responses were covered by focused Cloud regressions where selected, not separately reproduced in this runtime session. HD was preserved in source but not re-certified by this security run.
- The full automated `auth-entry.spec.ts` / `prod-matrix.spec.ts` suites were not rerun: the current runbook forbids Cloud browser jobs and local product harnesses. Actual secure login, protected journeys, switching and negative controls were performed in the real browser; those are not relabeled as the automated suites.
