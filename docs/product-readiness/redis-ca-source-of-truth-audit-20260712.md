# Redis CA Source-Of-Truth Audit

## Result

The active external Redis publisher CA is the `internal-http-ca.crt` entry in
the Helm-owned `internal-http-pki` Secret. Its approved SHA-256 fingerprint is
`6afafe66ef025599023bf59e48532ec33abc34e3b307622bb86db1113fb4fed2`.

There is no `veyviz-redis-ca` Secret in the production namespace. The external
filename `veyviz-redis-ca.crt` is the download name presented to publishers;
it is not the Kubernetes Secret name.

The similarly named Terraform-managed Secret Manager certificate
`vevyiz-tenants-premium-cell-live-video-internal-http-ca-cert` is not the
active Redis publisher CA. Its enabled version has a different fingerprint.
It must not be substituted into the Redis publisher path without a coordinated
gateway certificate rotation.

## Drift Cause

Helm preserves the existing `internal-http-pki` data during a normal upgrade.
The production values previously did not pin the approved CA fingerprint, so
configuration validation could not distinguish the current CA from an obsolete
release value. Release rollback or recovery from the wrong PKI material could
therefore restore a certificate that clients do not trust.

## Fix

- Production values pin the approved CA SHA-256 fingerprint.
- The PKI template validates the existing CA before reconciliation.
- A mismatch fails the Helm operation before the Secret is changed.
- The approved fingerprint is written as Secret metadata for hash-only audit.
- No certificate payload, private key, Kubernetes Secret, or Secret Manager
  version was changed by this source fix.

## Deployment

Deploy the chart through the normal digest-pinned Helm release path. The
server-side dry run must pass first. The upgrade will add the fingerprint
annotation while preserving the existing PKI bytes. If the fingerprint differs,
stop and use the controlled PKI rotation procedure; do not bypass validation.
