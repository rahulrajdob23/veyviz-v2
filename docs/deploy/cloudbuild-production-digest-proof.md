# Cloud Build Production Digest Proof

## Status

- Proof captured at: `2026-07-04T10:57:06.5996191+05:30`
- Source commit submitted: `75d6cceb7d40bfb1ee100d4dede4da7a1094271c`
- GCP project: `vevyiz-tenants`
- Cloud Build region: `asia-south1`
- Artifact Registry: `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz`
- Cloud Build config: `cloudbuild.images.yaml`
- Build tag: `fpc-75d6cceb7d40-20260704T044726Z`
- Build ID: `b6451b6d-a1ed-4fe2-ba01-525a10223057`
- Build status at capture time: `SUCCESS`
- Build finished at: `2026-07-04T05:22:47.502133Z`
- Build log: `https://console.cloud.google.com/cloud-build/builds;region=asia-south1/b6451b6d-a1ed-4fe2-ba01-525a10223057?project=700179369210`

The Cloud Build job was submitted through the repo Cloud Build config with explicit substitutions:

```powershell
gcloud builds submit --project=vevyiz-tenants --region=asia-south1 --config=cloudbuild.images.yaml --substitutions="_REGISTRY=asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz,_TAG=fpc-75d6cceb7d40-20260704T044726Z" --async --format=json
```

## Validation

- `node tools\deploy\validate-cloudbuild-images.mjs cloudbuild.images.yaml`: passed with `OK Cloud Build image config validation: 22 images`.
- `pnpm run deploy:cloudbuild:validate`: attempted first, but the package manager bootstrap stopped on the workspace ignored-builds guard before the validator ran. No dependency or workspace metadata changes were kept.
- Artifact Registry repository lookup passed for `projects/vevyiz-tenants/locations/asia-south1/repositories/veyviz`.

## Image Digest State

Cloud Build completed successfully and `results.images` contains immutable digests for all 22 submitted images. The full digest list is recorded in `artifacts/deploy/cloudbuild-run.json`.

| Image                       | Digest                                                                    |
| --------------------------- | ------------------------------------------------------------------------- |
| `alerts-service`            | `sha256:7bb33f394dd325ca186bacfdc16ead65f184ce6caff7ad826ff19f8017ba1152` |
| `analytics-service`         | `sha256:642e4c33c6900cfe0f973c60517febb372b49e497bee6d10e302212846a76845` |
| `api-gateway`               | `sha256:1fb045dae517f2a556c0a3b3d428f44688e1074ef5770fde904c17c65ced71ce` |
| `cloud-processor`           | `sha256:7604f4b338f053f4060ae2559ced6fdf783ded17bafdcd3f98df61bc2b532ff0` |
| `device-identity-service`   | `sha256:6a7c07b5c4793ea4c24de842d87af0458d33ddc9fadbad358ccc573b1eb9ac6b` |
| `forensics-service`         | `sha256:9dab9ba6d03d34630466e3a17e1d650ebb61b0e3d9ce1eb780a9b8c4c7d00154` |
| `integration-dispatcher`    | `sha256:60183ebf12a4a3695cb3c3953279eb0bcbe5d133abdd5b6289640c397b288f92` |
| `keycloak`                  | `sha256:c0859e8ead7a032a9e10c31cfbe00b199439d10dcbd068b68a4124d45556786a` |
| `lpr-service`               | `sha256:2b1c287dca450d3ec3e11b81d5755b332eb12db9b7deb98c0b1878446031a470` |
| `legal-service`             | `sha256:0770d59615a4870e983d9435bf28dc8e0f84526a0a25e95a2c3e4f11517d6e30` |
| `policy-audit-service`      | `sha256:d886aa91bf595dd19e552a66653345ee254244f80d40a62d957889dbc5ef1f76` |
| `redis-publisher-bridge`    | `sha256:6b8f59e3ee7d78fdddc58af3f923e0fb2fced2e7e87a42c8065eb0c2f92eb85e` |
| `live-transcoder`           | `sha256:b662c77b27b8abcfc3d8507636b970458d6be2488ba54d3044ea8aea75d3cb21` |
| `mqtt-bridge`               | `sha256:059641853e210daea377fbc91048a676afea99bdc6fc16da0da3468813921b5e` |
| `operations-ledger-service` | `sha256:e02887224be47aa5dcc8d279617b79dc18af4c1b6e709e6906aa03e2e069c47c` |
| `recordings-service`        | `sha256:952bce37e21b4a903965e808a83ed21702945a07116d4cbd8b32e6d1d10f1b9a` |
| `reports-service`           | `sha256:8cb5042460ba010b52cb9aa80383e41ccf1cd4cea24a63adabc9cbeee300a636` |
| `runtime-config-controller` | `sha256:37606700deab2803a2f609fce61900dc0179dfe4d7ad726e435e304d643dd213` |
| `signaling`                 | `sha256:89e6c6862c7294114dc897ce94d90668e44b77e3f6b85bd7b4f3525c99e4174e` |
| `topology-service`          | `sha256:300e4d6dae4a527c288d7f20e44b5aef51a440a4112ab46c9a47c89914fff4fb` |
| `watchlist-service`         | `sha256:6d1c51bc02bd608290761fb0e340c4492f6b60b00089f67953ef406b10165b89` |
| `web`                       | `sha256:e248fb73631678565887f804bbe03fa8f185ea608befd61faffd5a67b725c6d5` |

## Provenance, SBOM, Scan, And Signing State

- Provenance: requested by `options.requestedVerifyOption=VERIFIED`; Cloud Build success metadata and source provenance are present.
- SBOM: no Cloud Build SBOM artifact was observed in the build metadata at capture time.
- Vulnerability scan: Artifact Registry reports `SCANNING_DISABLED` because `containerscanning.googleapis.com` is not enabled.
- Signing: no image signing evidence was observed in the Cloud Build metadata at capture time.

## Deployment And Rollback Impact

- No local Docker build was run.
- No local Docker push was run.
- No Terraform apply was run.
- No Helm install or upgrade was run.
- No runtime rollout was performed.

Rollback impact is registry-only for this proof step: these images were built and pushed but not promoted to runtime by this workstream. Runtime rollback is not applicable because no deployment occurred.
