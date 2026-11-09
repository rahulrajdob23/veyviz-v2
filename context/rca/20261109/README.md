# RCA evidence and prevention

The central narrative remains [DELIVERY_RCA_20261108.md](../../DELIVERY_RCA_20261108.md). This directory supplies supporting provenance, not a replacement RCA or operational ledger.

Luna low collected the 22 supplied chats, this coordinator chat and local RCA versions. Terra medium consolidated available evidence; Astra medium reviewed the selected prevention boundaries. Root applies repository changes and retains release authority. The original 56-finding body and all 70 Recordings episodes are preserved; overlapping records are not a unique-defect total.

[Coverage](coverage-register.json) records 36 content versions, 23 chats and their dispositions. The [claim ledger](claim-ledger.json) contains references and conservative classifications for 453 selected records. It contains no raw excerpts. Broad directions/question wrappers may embed details beyond their classifications. The historical 282-signal and 139-section indexes were retained rather than independently re-audited. No full tool-output, billing or runtime forensic replay is claimed.

Sanitized source copies and the collection manifests are available locally under `artifacts/rca-centralization-20261109/intake/`. Raw session archives, excerpts and copied source documents stay outside Git. Sanitizer revisions corrected over-redacted dates and masked credential-like or unresolved labeled values in derived copies. Bounded pattern scans cannot guarantee arbitrary text contains no secret.

## Executable controller boundaries

- `tools/quality/controller-state.py` provides locked, preimage-checked JSON replacement with exact backup, UTF-8 encoding before destination access, temporary-file verification and installed-byte readback. Root adopted it for the existing ledger, roster and submission-journal update. Historical scripts that do not call it remain uncovered.
- `tools/deploy/validate-qualification-request.py` validates the existing generic per-file Mongo request's serialized payload, environment, private volume and phase dependencies. The next constructor/submission continuation must call it on the same bytes posted. Source pins, expected cases, tool/dependency closure and actual qualification/custody remain separate existing checks. Other recipes retain their explicit validators.

Controller-only checks, from the repository root:

```text
rtk proxy python -X utf8 tools/quality/controller-state.test.py
rtk proxy python -X utf8 tools/deploy/validate-qualification-request.test.py
```

These temporary-file/JSON checks do not execute product code or services. Application builds/tests remain in Cloud Build and staging. The state helper provides single-file atomicity for cooperating writers; it is not a multi-file transaction, filesystem security boundary or exactly-once network protocol. Stale locks and unknown provider outcomes require reconciliation. Startup guidance is manual routing, not an automatic hook. Pack acceptance still requires the actual matching source, installed dependencies, actor/scope scenario and negative/recovery evidence.
