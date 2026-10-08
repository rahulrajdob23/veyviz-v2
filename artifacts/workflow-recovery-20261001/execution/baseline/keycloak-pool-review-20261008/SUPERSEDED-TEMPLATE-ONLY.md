The standalone keycloak-pool.patch and check-keycloak-pool.cjs are historical, superseded artifacts. Do not integrate them.
Use source-truth/keycloak-pool-source-truth.patch and source-truth/check-source-truth-pool.cjs after review.
The authoritative cost-cell Kustomize source now supplies the three string fields. The existing unchanged generator derives the existing ConfigMap dependency checksum and generated Helm output.
