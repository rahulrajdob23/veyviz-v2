# Phase 10F Alerts Private Media Signing WIF

## Executive Verdict

Phase 10F is complete for metadata-only private media signing readiness. Alerts Workload Identity is configured, the `alerts-service` Kubernetes service account is annotated, the private bucket prevents public access, and live alerts health remains `pass/pass/warn` with `alerts.media-signing.deep=pass`.

`productionReady=false`.

## Live Mutations

- Created or reused GCP service account `veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com`.
- Bound Workload Identity between `veyviz-qa/alerts-service` and the alerts GCP service account.
- Annotated Kubernetes service account `alerts-service`.
- Granted narrow private bucket/signing IAM for `gs://veyviz-qa-alerts-private-20260609`.
- Patched `alerts-service` metadata env for Workload Identity media readiness.
- Rolled out only `deployment/alerts-service` to revision `9`.

## Readiness

| Check | Result |
| --- | --- |
| Alerts Workload Identity configured | pass |
| Alerts service account annotated | pass |
| Private media bucket public access | prevented |
| Private media signing status | pass |
| Signed URL generated | false |
| Public media exposed | false |
| Secret values printed | false |
| Alerts health live | pass |
| Alerts health ready | pass |
| Alerts health deep | warn |

The deep health remains `warn` because optional compatibility checks are still warnings, but the media-signing readiness check is now `pass`.

## What Was Not Changed

- No public media was exposed.
- No real customer media was touched.
- No JSON service account key was created or committed.
- No broad Storage Admin grant is recorded.
- No public ingress was changed.
- No production readiness claim was made.

## Rollback

```powershell
kubectl annotate serviceaccount alerts-service -n veyviz-qa iam.gke.io/gcp-service-account- --overwrite
kubectl -n veyviz-qa set env deployment/alerts-service WORKLOAD_IDENTITY_REQUIRED- GCS_PROJECT_ID-
kubectl rollout undo deployment/alerts-service -n veyviz-qa
kubectl rollout status deployment/alerts-service -n veyviz-qa --timeout=300s
```

## Audit Criteria

Accept only if Workload Identity is configured without printing secrets, bucket public access is prevented, no signed URL or public media exposure occurred, alerts health remains live/ready pass, and `productionReady=false`.
