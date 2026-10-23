# N04 regression after Meta batch transaction repair

**Actual execution EXIT0: original five groups passed; separate fresh-process cold verification passed.** No product source, shared helper, build, checkpoint or original evidence changed.

Saved matrix N04 requires repeated/out-of-order valid callbacks, late failure versus delivery and unknown message handling: stored provider identity and forward transition policy must prevent stale overwrites, and unknown callbacks must not create delivery rows.

`N04-current-transaction-regression.cjs` is a new isolated clone of immutable `meta-callback-connected-owner.cjs` (original SHA256 `1c3ab14a0f5b8af32b48a051b1eb76b1c5eaa2c0eb8409f43f04418a22a7e262`). All five original executable oracle blocks are **byte-identical** (block SHA256 `9aeca01b48a7850374dcc9100e72b125a3d52800d1990936aacc74c23598d7b5`). Fixture-only changes: UUID namespace, 60-second watchdog, explicit native dependency freshness/hash guards, maximum two loopback messages/media/snapshots, sanitized failure summaries and unique receipt name. No transition/count/whole-record oracle was weakened.

Receipt: `N04-current-transaction-regression-2026-10-03T00-22-48.972Z-bbd4fafa-b518-4f0d-a23d-5b07cc3794b2.json` (SHA256 `f06a4dfba3741072e796521ce4f901cb20ecc943ebd94a2666e7a83c3c0289b3`). Retained database `n04_current_bbd4fafab5184f0da23d5b07cc3794b2`.

- Actual raw HTTP signature/tamper/phone refusal statuses were 403/403/403; wrong-recipient and unknown-message statuses were 503/503. Every job and attempt stayed exactly unchanged.
- Provider acceptance initially remained `submitted`. Authenticated delivered then read callbacks advanced native state. Duplicate, stale and late lower-rank callbacks returned 200 without modifying whole records.
- Repeated read and newer delivered/failed/accepted plus older read callbacks could not regress read truth; whole snapshot stayed exact.
- A known failed job advanced under real concurrent read/delivered callbacks (both 200). Final state was read; stale failure fields were removed.
- Independent native connection/owner cold reads matched both raw jobs and both attempts exactly. Each final public owner state was read; no extra provider submission occurred.

Separate readonly process receipt: `N04-current-independent-cold-2026-10-03T00-24-18.849Z.json`. Both jobs retained authenticated read/delivered timestamps, original provider identity, one attempt each, and no failure fields/payload. Whole raw hash `e132eb517202af84c4c839d9fe9e59816321d00d0d329dc47439e77347af2da1` stayed unchanged across native owner reads.

All **56 actual native source/dist pairs** were fresh and matched the just-executed N05 reviewed build. Before/final fingerprints were equal. No Topology or LPR product source is imported/pinned, so unrelated camera/materializer changes require no guard waiver. Only the immutable LPR fixture runtime helper is reused for local Mongo/transport utilities.

Driver SHA256 `0ff1df9aec618a7185d0265e8d43e7fc5252df773583afeb72a2b4b924107f76`; pins SHA256 `26020a224864c3bf2b6dd5237adc5ece8690c0fe11dbeb799d353c751d7c0ded`. Both native runs ended with all owned clients/connections/servers closed; UUID fixtures retained.

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N04-current-transaction-regression.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N04-current-independent-cold.cjs
```

Limits remain the original native proof limits: external Meta/storage transport is a capped loopback protocol input, while native image validation/upload/template handling, raw Gateway route, internal RPC verifier, callback CAS/order and Mongo persistence/readback are real. No real WhatsApp/email, handset delivery, human OIDC, mTLS, deployment or provider inbox receipt is claimed. N05's separate eleven-group current transaction/race/privacy proof remains independent and immutable.
