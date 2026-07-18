# TPC Device Identity mTLS Final Proof

## Result

`PASS`

On 2026-07-12, the deployed Device Identity owner was verified to mount the
Terraform-managed service-client CA certificate and private key through its
dedicated SecretProviderClass. Pukalakkatt legal access was already accepted;
no legal acceptance was performed by this proof.

A fresh Pukalakkatt proof client followed the Product-owned lifecycle:

1. Service-client creation returned HTTP `201`.
2. Bootstrap-token issuance returned HTTP `201`.
3. Certificate issuance returned HTTP `201`.
4. The fresh certificate connected to `ingest.veyviz.com` with successful TLS
   verification.
5. An intentionally empty calibration-readiness payload reached Product
   validation and returned HTTP `400`.

HTTP `400` is expected here: the payload was deliberately invalid so the proof
could verify mTLS and routing without creating alerts, analytics, Ledger rows,
or provider deliveries.

The canonical Kustomize Device Identity SecretProviderClass was also corrected
to include both service-client and device issuing CAs, and its regression test
now inspects the Device Identity document instead of the whole shared file.

No certificate, private key, bootstrap token, or secret payload was printed or
committed.
