# Five held fixes — staging proof and release record

## Scope and ownership

Root owns releases, staging assertions and Git consolidation for Analytics detail requests, Notification Settings saves, Watchlist note clearing, Reports labels/recovery and recording archive protection. This is not completion of the 133 acceptance families.

The parallel Alerts redesign, chat `01a16f1f-9d1d-7842-9fd1-c0b2cfd63c17`, owns its separate `alerts-workspace` checkout. Its uncommitted changes and redesign are excluded from this release and consolidation. The connector bundle is excluded. The thirteen peer-policy changes remain reverted; the HD fix is retained.

## Verified staging results

- Revision 209: Analytics detail range/camera changes and close/reopen retain the current selection; foreign-site access is denied. Deterministic response-order coverage is from Cloud tests, not an injected staging response-order experiment.
- Revision 209: an empty Watchlist note persisted across owner read and reload on the disabled disposable profile. Original note restored; protected profile fields and media references preserved.
- Revision 209: Notification Settings saves and language changes persisted across reload. In-flight controls were disabled. The temporary non-deliverable recipient was removed and the original empty recipient list restored; no messages sent.
- Revision 210: one report creation request committed successfully while its response was deliberately dropped. Read-only exact-run recovery displayed the same saved report, with no second creation request and no email. Its original PDF downloaded successfully (1,035,090 bytes; SHA-256 `7fe866918fa96a941652a015a967127a5889c60de22c1053ffe0302d7c199f83`).
- Revision 212: all-authorized-sites generation succeeded with the owned archived site present. Saved report `RPT-realmtesti-IDEM-058840bc6b0143228c3393f5` displayed “Report is ready”; its English original PDF has 14 pages, 1,011,519 bytes and SHA-256 `08e4f3e57f82884680080baff26e96de0520d2cfb5d109766c54c1b3508b1b3a`. Preview and PDF reference the same saved report. Missing observations remain unavailable/partial, not invented zeroes.
- Revision 212: a fresh realmtesting session received the explicit 404 problem response for the controlled foreign-tenant PDF and 403 for the foreign site. Its own PDF remained available with the same hash afterward. The older report `RPT-realmtesti-IDEM-b604c0f2edd56b7671c6cea2` remained exactly 999,626 bytes / SHA-256 `1c9feaa38648aee6c0ca9487d4c90cfc3bccff1af0f024b2ecce5eafb7e23931`.

## Additional confirmed defects and remaining proof

- Aggregate Reports rejected an otherwise authorized tenant when one owned site was archived. The shared read-only owner-scope correction permits legitimate archived inventory while retaining tenant, camera, malformed-scope and permission checks. Write admission remains unchanged. The four owner images were deployed and the aggregate/PDF/foreign-denial retests above passed.
- Topology inherited a Kubernetes-injected TCP URL as its Recordings port and read the nested withdrawal receipt as a flat object. Explicit host/port/existing TLS configuration and the actual nested receipt contract are corrected. Canonical deployment `f4911e7f-d571-4e29-a332-eb715ae4921c` succeeded once as revision 211. Independent capture and runtime smoke passed; only the Topology image, three connection keys and dedicated checksum changed. Actual archive completion still requires the queue correction and product proof.
- Runtime publication selected its batch before excluding stale policy versions, starving current requests. The correction scans current eligible rows before applying the batch limit. Cloud tests passed 193 Node cases and a real-Mongo case; the controller was deployed in revision 212. Actual archive publication and final write/history assertions remain separate acceptance requirements.

## Final deployment

Canonical `be62a649-536b-401e-a63e-efcded9ad1da` succeeded as revision 212. Exactly Reports (owner and printer), LPR, Watchlist, Recordings and Runtime Config Controller images changed: five services, six slots. Web, Gateway, Alerts and Topology stayed at their previously qualified versions. The assembled capsule passed 166 Python tests / 732 Node fixtures and all five native source/image/check joins.

Independent capture `6baba8ab-1e70-4bbb-9af6-b90b4571d8d5`, runtime smoke `bfe8fc06-278b-4af8-85dc-253b5e168f16` (5/5), and all-policy comparison `3a5fd400-ddb2-4a56-849e-6487568ed322` succeeded. All 36 controller identities, unaffected image/settings values, chart content, security objects and Topology's three repaired connection keys/checksum were preserved. All 64 desired policies and 59 stored/effective cameras were exactly equal, including identity, flags, content and version. Publication progress is retained separately and is not a policy-comparison exemption.

## Unfinished archive UI acceptance

### Human confirmation and current-version reconciliation

The user confirmed the original disposable site's normal Archive retry on 25 October. The submitted APPLIED observation `48e47547-ac60-4430-92a8-f40ca4c89f00` failed before any native assertion: its frozen revision-212 Gateway image guard rejected the independently authorized Alerts release's newer Gateway. The wrapper and retention steps succeeded; neither establishes archive acceptance. Five original objects are retained and generation/size/hash verified. The actual UI still displays pending.

Read-only reconciliation `9814776f-0589-430a-a8e8-33c7dab41a3c` subsequently succeeded in all three steps; 57 generation-bound originals were verified. The human retry reached the owner: Recordings now has an `applied` receipt with the exact original expiry `1792867728201`. Original archive actor/time, historical record, positive-control hash and 1,673-byte media content are unchanged. The site still saves `pending/runtimeApplied:false/generation:966`, while the independent owner has generation/applied generation 966, all three targets Applied and the exact OFF policy published with withdrawal confirmed. This is not complete archive acceptance.

Root and bounded Astra review identified the remaining retry defect: it requested a new generation before checking whether the saved previous generation had completed. The correction first verifies the saved generation, all three target receipts and published OFF policy; only unproved or failed prior work uses the existing repair path. Three real-Mongo regression variants cover completed, failed and unpublished prior requests using an increasing generation mock. Implementation is committed as `a62e45d50`; isolated image/check source `25af5a9074240c3cc72afc4be0d0e2d08e4b9acc` contains exactly those two Topology files over the actual deployed source. Cloud checks, image and deployment remain required. No further manual retry, new reservation or runtime change is credited by this source correction.

The isolated image build `f1d1e160-92dc-4fb2-be20-aa48a0c6d6fe` succeeded with digest `sha256:f665d48845c3a356b0e4a368d6d0aa6c7d5d37a970c9073bd9544a040010cce3`. The finite Topology-only admission recognizes only that fixed image/source and exact six-step check recipe; its older profiles remain unchanged, with no new chart/configuration exception. Source and controls are pushed to `master` at `479513254facbfc0384670d2e3baee55ab5ffc7f`. Staging has not been changed for this correction. The parallel Alerts owner retains its Web rollout window before Root takes a fresh baseline for a Topology-only release.

Astra recommended current-runtime/source compatibility proof and the same original assertion, without rollback, redeployment or weakened guards. The actual revision-214 snapshot preserves all four deployment identities and the Recordings, Topology and Runtime images. Gateway alone changes to `sha256:07ef9312f3e843c2ee8f9392ca9bd0990c8c4f4c7caa8bd954da029604d28bc5`. Twenty-one archive, authentication and Web caller files remain byte-identical across the actual image sources; unrelated Alerts changes are disclosed. The new read-only reconciliation `9814776f-0589-430a-a8e8-33c7dab41a3c` retains the three original read helpers, fixture, actor, time, media and control oracles. It asserts no desired pending/applied outcome and performs no archive, mint, ingest or deletion. Its qualified result is recorded above.

Root also identified shared authentication between in-app browser tabs: signing into realmtesting coincided with the parallel Alerts chat's observed tenant change. Root closed its own tab and stopped further shared-login changes. Separate tabs must not be treated as independent account sessions. The fresh reservation test remains held pending original-site reconciliation and availability for two supported manual confirmations.

Focused Cloud checks `3fc5675d-1865-4fdf-a8c3-d27543c2ae1c` passed 180 Jest cases across four suites including nine real-Mongo cases, TAP4+4 and the focused Helm case. Cleanup is verified and 37 original generations retained. Release-control qualification `f0a93d1c-169d-4981-9519-666a8a2896d6` passed 171 Python and 732 Node cases; nine original generations verified.

The user subsequently replied “Not available now” for the two timed confirmations. No new reservation or timer may start. Independent delivery continues; the remaining browser assertions stay explicitly incomplete.

### Earlier interrupted automation — retained history

Do not mark archive acceptance complete. The original disposable site's retry opens the correct native JavaScript confirmation, but browser automation cannot accept it: the documented dialog API and bounded raw Chrome alternative time out in `Emulation.setFocusEmulationEnabled` before dialog acceptance. Both in-app browser and a separate Chrome test tab were tried; Astra reviewed the alternatives. No application confirmation override or internal archive call was substituted.

Chrome also reported that its ChatGPT extension must be updated when attempting to preserve the test tab as a handoff. No durable live-tab handoff was established. Do not assume an old confirmation or tab identifier remains usable after cleanup; a human can complete the original disposable site's normal confirmation, or automation can resume after its supported dialog path is repaired.

Read-only staging reconciliation `62b527fb-7474-4ffa-a523-214ff9fb596d` succeeded after the interrupted confirmations. The original site remains archived with the exact original actor/time, but its saved archive state remains pending and has no Recordings receipt. Independently, runtime generation/applied generation are both 965, all three targets are Applied, and the exact camera's version-2 OFF policy was actually published. Thus the queue correction is effective; the unaccepted UI retry still prevents the final saved archive receipt.

The original historical record hash, positive-control hash and exact 1,673-byte media content all match the before evidence. The original applied-state packet is held until a real retry is recorded. The new unexpired-reservation composition is deliberately unrunnable until actual fixture bindings and a successful supported UI-confirmation receipt exist. No second fixture or upload reservation was created for it.

Remaining order: reconcile persisted state; complete the actual native UI retry; run the prepared original applied-state assertions; then prove the still-valid reservation's pending-to-applied transition through both real UI confirmations in one Cloud execution. Do not remint after a missed deadline or waive the original oracle.

## Evidence

Private originals and sanitized assertions are retained under `artifacts/held-five-release-20261024/`. Relevant subdirectories: `browser/`, `final/web-recovery/`, `archived-read-scope-repair/native-results/`, `runtime-queue-repair/native-results/`, and `controls/topology-recordings-release/`.

Release 209–212 preservation comparisons verified controller identities, unaffected images, settings and security objects. Final preservation evidence is `final/archive-owner212-postrelease/native-results/post212-preservation.actual.json`; 127 generation-pinned post-release originals were verified. Browser result receipts include `reports.all-sites212.actual.json` and `reports.scope-and-history212.actual.json`. Archive UI/write/history completion remains open; source preservation in master is recorded separately after the final Git verification.

Twenty-two selected closing evidence/draft files are independently retained with generation-pinned readback verification at `gs://veyviz-staging-release-evidence/held-five-release-20261024/private/closing-evidence/355592cdc109670402286420c9e0eba31c88992f221b500b31e9867123ab3fff.tar.gz#1792874452397450` (102,011 bytes; SHA-256 matches the object name). This preserves the useful unsubmitted reservation composition without committing private browser/session evidence or credentials.

Redeployment or rollback uses `tools/deploy/invoke-veyviz-staging-deploy.ps1` with a fresh actual baseline and qualified admission. Saved one-use release admissions must not be rerun unchanged. No direct cluster mutation is authorized by this record.

## Explicit limits

The expired pre-archive reservation does not prove the still-live reservation variant. No such pass is claimed. Saved PDF language follows the frozen report configuration; revision 212's downloaded PDF was independently inspected as English, while retained revision 209 Arabic evidence remains in its original scope. Full accessibility, the broad role catalogue and all 133 families were not rerun.
