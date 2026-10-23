# Transfer and final verification

This handover is source/documentation delivery. It is not completed acceptance,
a new deployment, a consistent database export or an external custody transfer.

The authoritative final receipt is **`FINAL-TEAM-TRANSFER/FINAL-TRANSFER-RECEIPT.actual.json`**
under the original custody directory:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/`

It records the final published documentation commit, fresh remote readback, archive
filenames, byte counts, SHA-256, entry counts, CRC verification, preserved/omitted roots,
validation receipt and incremental-bundle prerequisites. Its destination is local custody;
no external recipient has received the payloads during this handover. Resolve its latest
actual file, not an earlier similarly named historical receipt.

## Receive and verify

1. Start from published `codex/release-v2` and its verified final receipt commit. Read
   `docs/operations/FINAL-TEAM-HANDOVER-20261008.md` first.
2. Receive `team-documents-and-recovery-20261008.zip` and its SHA-256/entry manifest
   through the agreed secure team channel. It mirrors maintained documents and selected
   original indices/configuration/source snapshots with per-file original locations.
   Extract to a separate recovery directory, never onto a live checkout or database.
3. For offline history recovery receive the original `complete-repository-history.bundle`
   plus `release-handover-incremental-20261008.bundle`. Verify both with Git. The incremental
   prerequisite is original published `0dd8124a9500d7247e47feaff7797519b32fc5da` (use the full actual
   prerequisite from the receipt). The original bundle contains that history. Import the
   old bundle first, then the incremental, into a separate repository. A normal fresh
   origin clone already contains published release history; it does not need both bundles.
4. Receive restricted raw evidence only after content review and approved secure transfer.
   `recoverable-evidence-20261008.zip` retains non-engine catalog payloads and its content
   manifest. It may include session/bootstrap material; ACLs and ZIP CRCs do not sanitize it.
   `runtime-evidence-20261008.zip` is the FAILED INCOMPLETE first attempt; never use it as
   a complete transfer or database backup. The old `uncommitted-drafts-and-native-source.zip`
   also has potentially sensitive auth/config entries. Keep both restricted.
5. Reconcile every excluded/missing/unstable path listed in the final archive receipts.
   All 38,090 non-engine catalog entries were captured; 38,089 were stable during
   their reads. The one active `mongod.log` changed as Mongo appended it: its captured
   bytes are preserved but are explicitly an unsealed log snapshot. No catalog paths
   were missing. All archive entries passed CRC; strict unchanged-file qualification
   exited1 for that log, preserved in the separate qualification receipt.
   One identified live MongoDB engine store remains in place: 79,459 catalog entries,
   2,152,285,856 bytes. A valid authorized database export is required for another-host
   continuity. The handover does not copy live database engine files or stop databases.
6. Transfer `C:/secure` credentials/private runtime overlays separately using the operator
   channel. Credentials and private keys are absent from the documentation package.
   CurrentUser-DPAPI sessions are not generally portable; use the actual checkpoint
   lifecycle and approval-accounting table before authorized genuine reauthentication.
7. Rebind absolute Jest/runtime/dependency paths on the receiving host. Install locked
   dependencies; junctions, containers, private overlays, device authorization and
   cloud/provider state are not installed by the archive. Restore connector visibility,
   inspect retained jobs and obtain explicit execution ownership before launching work.

## Coverage validation versus product proof

`HANDOVER-VALIDATION.actual.json` checks all133 distinct ledger IDs, exactly22 open
IDs, verbatim open sequence/oracle fields, all17 implementation packets, both external
governing plans, source mappings, local references and original primary preservation.
The machine-readable OPEN-22 and SOURCE-ACCESS inventories preserve actual evidence
and explicit local-only/unknown boundaries. These are handover completeness checks;
they do not close product acceptance. The final receipt adds actual archive and Git
publication verification after this document is committed, avoiding a self-referential
commit hash inside the commit itself.
