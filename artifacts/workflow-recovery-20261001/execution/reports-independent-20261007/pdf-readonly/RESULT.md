# W06 retained PDF read-only inspection — 2026-10-07

**Blocked on retained bytes and full frozen snapshot. No pages rendered; no R18/P05/P06 acceptance.** Stop at this exact owner reference; no live database, service, provider, authentication or report-generation call made.

Owner artifact ID: `RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906`.

Retained byte reference:

- Database: `workflow_w06_26ad8a1446c443b1aafeb17999870e63`.
- Collection: `w06_owned_media_objects`.
- Exact selector: bucket `w06-26ad8a14`; objectKey `reports/2950dbef9fe422df2c52daa07422e70672f32c1222b2fa9710ae0ee2b4c837fd/fbd49c267691a47519539019299dd9ea3e8504f07d13a9f25b0de57cd33b5370.pdf`.
- Field: native BSON `bytes`; generation1; size4837; recorded PDF SHA256 `db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768`.

**Access requirement:** provide an offline, read-only export of this exact archived object document's `bytes`, plus the associated `reportRuns` frozen record for tenant `f06-8c48a3cf` and this report ID. No service restart or report recreation needed. Examined receipts retain metadata/hashes, not PDF bytes, full frozen snapshot or template HTML; the File-SDK source locates bytes only in owned Mongo. No file/private-byte path was present in these selected receipts. Do not infer filesystem absence beyond these exact references.

## Custody actually verified

- Main receipt `W06-continuation-2026-10-05T08-55-33.262Z.json` hashes to `9496b3f3dd35ed49a2cfa7c08041cb40559681e757a7a9535f6beb0dd02ff514`, exactly matching retained final independent verification.
- Cold receipt `W06-cold-2026-10-05T08-55-31.208Z.json` hashes to `18eddeec5f2e7806c29e1e9ae5e98a3c9899d0d409abba204446ef8ed5ded9bb`, exactly matching retained final independent verification.
- Both operator/viewer chains in both receipts record the same report ID and byte hash, profile total1 and period matches1. This is retained completed native chain evidence, not a fresh byte read.
- Main native artifact metadata records generation1,4837bytes, application/pdf and frozen snapshot SHA256 `a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf`.
- Main artifact rendererVersion is **`enterprise-pdf-v1:pdfkit`**; report assembly explicitly describes native PDFKit reduced-fidelity output. This older artifact is not exact candidate Chromium tagged/outlined output. No candidate-coverage claim.

Byte SHA, pages, headings, PDF tags/language, glyphs, text/facts reconciliation, clipping and page breaks **not independently inspected** because raw bytes/full snapshot are unavailable in the examined offline references. Pages/tags/language remain unknown, not failed. Original receipts retained; only this new folder written. No broad rescan, new mock test or runtime action.
