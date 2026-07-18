# TPC Forensics Live Proof

## Result

`BLOCKED`: source, deployment, tenant callback identity, DNS, and owner-service
network paths are live. A fresh end-to-end processor callback cannot be claimed
because the KGF admin is currently stopped by the Product legal-acceptance gate.

## Proven

- Forensics processor is enabled through Helm and its bearer token remains in
  Secret Manager.
- Callback client ids are tenant-scoped for KGF and Pukalakkatt.
- Forensics resolves and reaches its dependency facade.
- The facade resolves and reaches Topology, Watchlist, Recordings, Policy Audit,
  and Device Identity on their declared TCP ports.
- Helm revisions 344-345 deployed the network repairs with focused render tests.

## Not Claimed

- The failed pre-repair search returned HTTP 500 after the owner ingress timeout.
- No post-repair external processor acceptance or callback result is claimed.
- Codex did not accept legal documents on the operator's behalf.
