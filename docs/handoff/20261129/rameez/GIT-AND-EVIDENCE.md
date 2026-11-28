# Git revisions and evidence

Repository: [accumenbridge/veyviz-mobile-app-v2](https://github.com/accumenbridge/veyviz-mobile-app-v2). The working copy of this handoff is `E:/vw/veyviz-rameez-engineering-handoff-20261129`, on local branch `codex/rameez-engineering-handoff-20261129`. Its base is `27c3a7f9aa6105ce441e9b87f3c83a103b844963`, the locally recorded `origin/master`. This branch contains the handoff documents. Application code remains on its original source branches.

Use the exact source SHA for review. A rollout commit describes a release, and the per-service source commits identify what was built. The branch names below are from local branches and cached remote-tracking refs. The direct remote ref check failed, so current remote availability was not independently verified. Local Git resolves every listed source SHA.

## Source map

| Work | Exact Git commit | Branch or cached remote ref | Local checkout for review |
| --- | --- | --- | --- |
| Pre-existing measurement-work contract | `eb6fa11120b2e3604c1468bd38a3d3aefb803db8` | Ancestor of cached `origin/master` | `E:/vw/veyviz-mobile-app-v2` |
| Runtime admission, exact release 424 executor | `6950b32862f9d799d93570bfaaface67f38fdcfb` | `origin/codex/rameez-measurement-runtime-20261128` | `E:/vw/veyviz-rameez-measurement-runtime-20261128` |
| Private snapshot storage and signer plan | `5c84005f2deb36cb97ceae9eb54773d0b7f710f5` | `origin/codex/rameez-lpr-storage-20261128` | `E:/vw/veyviz-rameez-lpr-storage-20261128` |
| Private LPR service, installed in 425 | `660cb7db453b468e23c5cbf32fb5adf5c5c1cc11` | `origin/codex/rameez-lpr-qualified-20261128` | `E:/vw/veyviz-rameez-lpr-qualified-20261128` |
| Gateway integration, installed in 425 and advanced in 427 | `1b3fc1971a9de1cf05dff38ceaa1ce2575fefb9d` | `origin/codex/rameez-commissioning-core-20261128` | `E:/vw/veyviz-rameez-commissioning-core-20261128` |
| Device Identity machine connection, installed in 425 and advanced in 427 | `aec96f40d7024d1a0038eb6da4a99c2d5c96dbab` | `origin/codex/rameez-measurement-session-20261128` | `E:/vw/veyviz-rameez-measurement-session-20261128` |
| Web admin form introduced | `69d08b1a2d6c24a6df019feb061b1357638c7112` | Ancestor of `origin/codex/rameez-lpr-observation-web-20261128` | `E:/vw/veyviz-rameez-lpr-observation-web-20261128` |
| Web observation UI and form, installed in 425 | `7526f43be464e9470f30df37f461f42312fce483` | Ancestor of `origin/codex/rameez-lpr-observation-web-20261128` | `E:/vw/veyviz-rameez-lpr-observation-web-20261128` |
| Web assignment request fix, installed in 426 and retained in 427 | `af7438872b5665d5ff8c870c08a22197671e2c7d` | `origin/codex/rameez-lpr-observation-web-20261128` | `E:/vw/veyviz-rameez-lpr-observation-web-20261128` |
| Watchlist cutoff fix, installed in 422 | `b1239b686dd7e31fc98c7b8a692bc6f24427e013` | `origin/codex/external-blockers-watchlist-20261128` | `E:/vw/veyviz-external-blockers-watchlist-20261128` |
| Gateway Core, installed in 427 | `b0f6b1f209b6b89351d6764742b0936e01a26f93` | `origin/codex/measurement-plan-genesis-core` | `E:/vw/veyviz-rameez-commissioning-core-20261128` |
| Device Identity, installed in 427 | `67c5b4d9f70cbdfd230b539d82ac2d63da91c36e` | `origin/codex/measurement-plan-genesis-di` | `E:/vw/veyviz-rameez-measurement-session-20261128` |
| Tenancy, installed in 427 | `883564e08897d4a83f7dd369470a92660a8aad28` | `origin/codex/measurement-plan-genesis-tenancy` | `E:/vw/veyviz-measurement-plan-genesis-tenancy` |
| Analytics, installed in 427 | `b91229af901047be2f6753adbedece149069a8fc` | `origin/codex/measurement-plan-genesis-analytics` | `E:/vw/veyviz-measurement-plan-genesis-analytics` |
| Alerts, installed in 427 | `4b6fa1525da0d38bd79b2331dff874cfab98f7aa` | `origin/codex/measurement-plan-genesis-alerts` | `E:/vw/veyviz-measurement-plan-genesis-alerts` |
| Release 422 executor | `8140c49f7b5256bdff89bc8ab4a83c2129d4aeb8` | `origin/codex/external-blockers-release-r421` | `E:/vw/veyviz-external-blockers-release-r420` |
| Release 425 executor | `611053e3c2a6ff0c023a9a6a09a724470fcec899` | `origin/codex/measurement-lpr-release-r424` | `E:/vw/veyviz-measurement-lpr-release-r424` |
| Release 426 executor | `27bdd93ffb428de5f1cad40203efe273a4db616e` | `origin/codex/measurement-encoding-web-r425` | `E:/vw/veyviz-measurement-encoding-web-r425` |
| Release 427 executor | `f49ccc65b2755d104b98ea6d1b8515656d9b3b44` | Ancestor of `origin/codex/scoped-commissioning-r426` | `E:/vw/veyviz-scoped-commissioning-r426` |
| Historical mock sender, corrected ingest address | `55b77d95ca5ca4ba63036a7f1cef4a576edb0adf` | `origin/codex/scoped-commissioning-r426` | `E:/vw/veyviz-scoped-commissioning-r426` |

The post-base implementation revisions in this table are absent from the locally recorded `origin/master` history. No merge, rebase or push was performed for this handoff. In particular, the local measurement runtime branch has a later configuration change. Review the committed source and release plan rather than assuming today’s checkout exactly matches an earlier staging revision.

Useful files at the above commits:

- Existing work assignment: `libs/contracts/src/ai-measurement-work-v1.ts`.
- Admin form: `apps/web/components/service-clients/measurement-assignment.tsx`. Form rendering and IAM visibility are in `service-client-ops.tsx` in the same folder.
- Assignment authorization: `services/api-gateway/src/api/service-clients/service-clients.service.ts`. Plan check: `services/tenancy/src/entitlements/measurement-ai-plan.service.ts`.
- Historical mock sender: `tools/product-proof/scoped-commissioning-mock.cjs` and its self-check. Review the historical sender's assumptions before designing a laptop-only external check.
- Release plans: `tools/deploy/cloud-runtime/measurement-lpr.plan.json`, `measurement-encoding-web.plan.json`, and `scoped-commissioning.plan.json` on their respective release branches.

## Git source versus Cloud Build job for release 427

The shorter values mentioned in some earlier task notes are Cloud Build ID prefixes. The matching service source SHAs appear in the source map above.

| Service | Cloud build job |
| --- | --- |
| Gateway Core | `62f3f9d4-33d3-43e8-b6b9-8d0f48d47591` |
| Device Identity | `b8b31759-afcc-4181-b79f-0e1661370189` |
| Tenancy | `a6a85191-03f5-4af4-b142-7a6a2094316f` |
| Analytics | `56d0f529-7705-48ad-a889-46bd6db3f826` |
| Alerts | `f7e23dcf-dc5a-43c6-a56a-5af9a88b1c9a` |

## Staging evidence

All release and test jobs here are historical references. They should not be replayed from this handoff.

| Checkpoint | Evidence |
| --- | --- |
| Release 422 | [Watchlist rollout](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/544f389d-cb4a-4073-8894-07eddcceed68?project=veyviz-staging). Seven automated owner cases passed. |
| Release 424 | [Measurement runtime rollout](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/87a40162-2422-49b1-9c1c-23c33e03ceec?project=veyviz-staging). The four signed-in Drawing publications returned success after the rollout. |
| Release 425 | [Measurement and private snapshot rollout](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/f8f47988-09a5-4116-8a41-96f4d9ee96f8?project=veyviz-staging). Private storage configuration and signer were verified. [Scoped readiness probe](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/e32b4cf9-517b-47f8-8b25-f2cce1e64a20?project=veyviz-staging) checked signing, indexes and anonymous rejection. It wrote zero snapshots. |
| Release 426 | [Web request-format rollout](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/b20b5f07-a509-4fa8-97a0-3fbb1b6d0377?project=veyviz-staging). Five Web suites / 53 tests passed. A correctly encoded request then exposed the server entitlement error. |
| Release 427 | [Last verified rollout](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/5b1a48bc-48bf-43fb-9435-aff518b8a5be?project=veyviz-staging). Five backend deployments converged and the Gateway health check passed. Rollback reference was 426 at the time of the release. The prior private LPR and Web changes were retained. |
| Final mock job | [Cancelled cloud sender](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/2be0df05-4f49-472e-8ead-e9d096aa6484?project=veyviz-staging). Connection was observed. No count, plate recognition or snapshot upload was submitted. |

Historical working notes in the original checkout are `context/CURRENT_TASK.md` and `docs/integrations/ai-data-contract-20261126/{RAMEEZ-COMMISSIONING-20261128,VALIDATION-20261128}.md`. Some entries predate the final submit and cancellation. This handoff records the sequence explicitly. The first assignment's final result is unknown, the other three were unsubmitted, and the last mock job was cancelled. Respect the release, actor and environment scope of each item of evidence.
