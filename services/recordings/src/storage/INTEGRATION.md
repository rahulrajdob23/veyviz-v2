# Recordings stored-object adapters: source integration

This directory contains implemented GCS, separate S3/B2 SDK adapters and read-only NAS/SSD object readers, not provider or runtime acceptance. All application tests remain NOT_RUN until the root Cloud qualification.

## Existing API compatibility

`StorageService` keeps all existing bucket/object APIs. `openPrivateObjectRead` now uses the GCS read adapter and pins the read to the generation returned by metadata when available. Legacy inputs without a provider still resolve to their recorded GCS bucket, never a currently selected provider. Existing signed upload/copy behavior and create-only export preconditions are unchanged.

`deleteObject` no longer reports success when storage is disabled or a provider deletion fails. The owner must retain durable intent and metadata on those failures. Genuine provider 404 remains idempotent through the existing `ignoreNotFound` option. This change intentionally exposes the old owner defect that catches removal errors and still deletes metadata; the root owns its repair.

## Frozen additive StorageService interface

Persist an owner-created `StoredRecordingObject` with `tenantId`, canonical `cameraId`, opaque `objectKey`, optional `version`, and either:

- Legacy GCS: provider missing or `gcs`, original `bucketName`, no binding ID/revision.
- Bound source: exact `provider`, `bindingId`, `bindingRevision`, no request-supplied bucket/path. The server configuration resolves the location.

New owner methods:

- `storedObjectCapabilities(reference)` — read, immutableVersions, manualDelete, verifiedUpload and retentionHolds supported by this implemented port. It allocates no reader.
- `readStoredObjectMetadata(reference)` — size/type/version metadata only, no video read. Use this to bind an intent or persisted source version before an action. Missing provider capability is not a permission denial.
- `inspectStoredObjectAvailability(reference)` — available/missing/unknown; only actual object absence with an available source is missing. Provider denial, inaccessible volume and changed versions remain unknown.
- `openStoredObjectRead(reference, {expectedContentType, expectedSizeBytes, rangeHeader?, signal?})` — exact bounded private stream and 200/206/range metadata. Called only after explicit Play/export and current owner authorization. The returned version and immutableVersion are facts, not raw locations. Existing `PrivateObjectRangeError` retains the 416 `bytes */size` behavior.
- `deleteStoredObject(reference)` — requires a persisted exact version. GCS applies its generation precondition; S3/B2 target the exact non-null VersionId without any governance-retention bypass. NAS/SSD always report `STORAGE_CAPABILITY_UNSUPPORTED`: pathname unlink is not an atomic identity fence against external writers. No IAM grant changes that capability.

Provider errors use `STORAGE_BINDING_INVALID`, `STORAGE_BINDING_UNAVAILABLE`, `STORAGE_OBJECT_MISSING`, `STORAGE_OBJECT_CHANGED`, `STORAGE_CAPABILITY_UNSUPPORTED`, `STORAGE_SOURCE_UNAVAILABLE`. Existing GCS provider errors remain available to private owner handling. Public handlers must translate these to safe response classes and never return provider error messages or filesystem paths.

## Root integration hunks, outside this worker's files

1. Recording metadata/model/schema: add the stored reference (or the equivalent flattened `storageProvider`, `storageBindingId`, `storageBindingRevision`, `storageObjectVersion`) as optional owner fields. Missing provider means historical GCS. The reference must be constructed from persisted owner metadata, never accepted from browser playback parameters. Validate canonical camera and tenant first.
2. Recordings owner metadata/availability/playback/delete paths: resolve this stored reference, apply current MediaOwner read/write policy and the exact current camera authorization, then call the new interface. For new bound providers require the stored binding revision and object version; retain old GCS generation/bucket references concurrently. New bound object keys must be `tenants/<tenant>/recordings/<camera>/...`.
3. Gateway private media metadata/proxy: carry an opaque approved stored binding/version or read through the owner; do not replace a NAS/SSD reference with today's GCS bucket. A provider/binding port is required in Gateway and Alerts independently before their corresponding I/O can claim support. No cross-service filesystem/database import. Preserve range/abort/private cache headers and Alerts' separate authorization.
4. Exports/Forensics: GCS copy/upload methods remain unchanged. This new NAS/SSD port is read-only and advertises no upload/copy/hold support. Do not route create-only grants or cross-provider copies through it until their actual writer/recovery path is implemented and qualified. A selected range still needs actual trim/remux, not a renamed whole-object copy.
5. Trusted runtime configuration: introduce `RECORDINGS_STORAGE_BINDINGS_JSON` through the existing private server configuration path. Entries are `{id,revision,tenantId,cameraIds?,provider:'gcs',bucketName}`, `{id,revision,tenantId,cameraIds?,provider:'nas'|'ssd',rootPath,volumeId}` or `{id,revision,tenantId,cameraIds?,provider:'s3'|'b2',bucketName,region,endpoint?,forcePathStyle?,accessKeyIdEnv?,secretAccessKeyEnv?,sessionTokenEnv?}`. Old revisions remain alongside new ones; duplicate ID/revision is rejected. The parser rejects raw credentials, arbitrary extra fields and mixed provider locations. S3 can use inherited default AWS credentials; explicit bindings use named inherited environment values. B2 requires its distinct HTTPS Backblaze endpoint and explicit credential environment references. No environment-global default can reinterpret old objects.
6. NAS/SSD admission: the approved root must already exist and contain `.veyviz-volume-id` with the configured ID. No directory or mount is created. Symlink roots/markers/path components and traversal are denied. Missing/wrong marker is source unavailable, never an empty recording list. File identity is an optimistic stat fence (`immutableVersion:false`), not a cryptographic checksum or provider retention promise. Actual mounts, permission/disconnect/full-disk/restart behavior require the approved Linux host/provider proof.

## S3 and B2 dependency request

The SDK adapter uses `@aws-sdk/client-s3` (`HeadObjectCommand`, `GetObjectCommand`, `DeleteObjectCommand`, `S3Client`, all lazy-loaded). Root independently verified published registry version `3.1164.0` and Node `>=20`; the [AWS primary package manifest](https://raw.githubusercontent.com/aws/aws-sdk-js-v3/main/clients/client-s3/package.json) agrees. Existing services use caret constraints with a frozen lockfile, so root owns the manifest addition `"@aws-sdk/client-s3": "^3.1164.0"` and Cloud-only lockfile generation in each actual I/O owner as it is wired. No dependency was installed and no manifest/lockfile changed by this worker.

S3/B2 metadata and GETs pin the persisted non-null VersionId; returned range/length/version must agree before a stream reaches a caller. A newly bound unversioned object remains unavailable/unsupported. Generic HEAD 404 is unavailable because it does not distinguish missing bucket from missing object; explicit NoSuchKey/NoSuchVersion identifies absence. Close/abort destroys the actual SDK body and service shutdown closes cached clients. The port exposes no new uploads, cross-provider copy, signed read URLs or hold-inspection capability. Those writer/copy/retention seams remain required integration work; existing GCS APIs stay unchanged.

B2 has its own trusted endpoint/region/binding/credential configuration and fixture cases. It must not inherit an unqualified assumption that every AWS feature works. No real S3/B2/NAS/SSD provider, client connector or footprint was contacted by this source work.
