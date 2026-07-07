# Pukalakkatt Camera Matrix Final Proof

Generated: 2026-07-05

Result: **PASS**

Requested matrix:

- Tenant: `pukalakkatt-builders`
- Floor/agent: `pukalakkatt-builders-edappally`
- Camera alias: `cam-01`
- Zone: `Entrance`

Live topology resolved the canonical camera ID as `pukalakkatt-builders-edappally-cam-01`, zone ID `pukalakkatt-builders-edappally-entrance`, and an active device binding for device `test`.

Cross-tenant checks found no KGF ownership of the Pukalakkatt canonical camera or agent. KGF does have its own `cam-01` alias in a different tenant scope, which is expected and not leakage.

Machine artifact: `artifacts/product-readiness/pukalakkatt-camera-matrix-final-proof.json`.
