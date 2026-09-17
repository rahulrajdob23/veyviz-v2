# l2-invitations round 8 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip reviewed: ce64c22d · E:/vw/review-l2-inv (detached, pinned) · 2026-08-12 · verdict: approve
Raw run: E:/vw/.review-scratch/l2-invitations-round8-verdict.txt (1013800 bytes)

## Verdict

approve

## Findings

No. On this tree, no defect found that permanently prevents first-administrator invitation or creates an effective unauthorized grant/leak. Remaining races produce dead bindings, lost diagnostics, or binding availability failures—not privilege elevation.

- **LOW — tombstone fence has timing gaps.** Check occurs before validation and transaction start ([iam.service.ts:1661](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1661), [iam.service.ts:1706](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1706)). A stalled request can pass fence, outlive five-minute grace, then commit dead binding after candidate retirement. Also, tombstone lands before candidate append ([tenant-invitation.service.ts:656](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:656)); crash or failed second append can leave live account fenced without reconciler-visible candidate. Normally changes-required for fence/liveness integrity. Under owner’s bar: LOW because neither schedule blocks invitation itself nor grants authority.

- **LOW — drop-oldest loses actionable orphan report.** Atomic bound itself is correct: filtered `$push` at [tenant-invitation.service.ts:696](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:696) serializes size test and append; concurrent pushes cannot exceed eight. But unconditional `$pop` at [tenant-invitation.service.ts:679](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:679) can discard an already-orphaned binding’s only candidate, including an extra candidate if another worker frees room first. Warning omits UUID, so report does vanish operationally. Tombstone prevents new writes; it does not report an existing in-flight orphan. LOW under explicit bar: dead UUID grants nothing, no leak, onboarding continues.

- **LOW — declared shared-key lift ceiling confirmed.** Own candidate survives because pull uses its `attemptId`; shared `(tenantId, principalId)` tombstone does not survive `deleteOne` ([tenant-invitation.service.ts:1261](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:1261)). Result can admit dead binding, but concurrent candidate remains for reporting and deleted UUID resolves to nobody. Stronger Keycloak check refusal is reasonable; remote availability should not gate every authorization write.

- **Confirmed — `attemptId` is genuine identity.** Only production `$pull` uses exact attempt IDs ([tenant-invitation.service.ts:728](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:728)). Failed-delete and sweep paths share helper. Reconciler calls `revoke`/`status`, so introduces no alternate pull ([tenant-invitation-reconciler.service.ts:127](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation-reconciler.service.ts:127)). M10 now reddens solely on distinctness assertion at [tenant-invitation.service.spec.ts:995](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:995).

- **Mutation archive credible, with one precision caveat.** 29 entries, 29 RED, zero GREEN/errors/module-resolution failures; every transcript nonempty with suite/test summaries. `assertCommittedTree()` prevents reported tracked-file loss. Current lane worktree clean at `ce64c22d`. Caveat: M9 mutates pull to `{}`—remove everything—not “UUID alone” ([proofs.mjs:205](E:/vw/.review-scratch/l2inv-r8/proofs.mjs:205)). Run is real; label overstates that specific proof. Source review still confirms exact-ID closure.

- **LOW — round-7 API Gateway ruling is right as tree/config judgment.** Both suites directly import undeclared `express` ([main.spec.ts:1](E:/vw/review-l2-inv/services/api-gateway/src/main.spec.ts:1), [mobile-recording-export-proxy.service.spec.ts:1](E:/vw/review-l2-inv/services/api-gateway/src/api/mobile/mobile-recording-export-proxy.service.spec.ts:1)); package declares only transitive platform dependency and typings ([package.json:32](E:/vw/review-l2-inv/services/api-gateway/package.json:32)). Bare resolution fails. Thus `116/924` may describe transient local dependency layout, but is not reproducible from committed dependency contract. Not lane-blocking under stated bar.

No `node_modules` in pinned review worktree. No Jest or TypeScript execution performed. IAM `24/303`, IAM typecheck, API `116/924`, and known API typecheck failure remain lane-reported claims.
tokens used
241,918
## Verdict

approve

## Findings

No. On this tree, no defect found that permanently prevents first-administrator invitation or creates an effective unauthorized grant/leak. Remaining races produce dead bindings, lost diagnostics, or binding availability failures—not privilege elevation.

- **LOW — tombstone fence has timing gaps.** Check occurs before validation and transaction start ([iam.service.ts:1661](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1661), [iam.service.ts:1706](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1706)). A stalled request can pass fence, outlive five-minute grace, then commit dead binding after candidate retirement. Also, tombstone lands before candidate append ([tenant-invitation.service.ts:656](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:656)); crash or failed second append can leave live account fenced without reconciler-visible candidate. Normally changes-required for fence/liveness integrity. Under owner’s bar: LOW because neither schedule blocks invitation itself nor grants authority.

- **LOW — drop-oldest loses actionable orphan report.** Atomic bound itself is correct: filtered `$push` at [tenant-invitation.service.ts:696](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:696) serializes size test and append; concurrent pushes cannot exceed eight. But unconditional `$pop` at [tenant-invitation.service.ts:679](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:679) can discard an already-orphaned binding’s only candidate, including an extra candidate if another worker frees room first. Warning omits UUID, so report does vanish operationally. Tombstone prevents new writes; it does not report an existing in-flight orphan. LOW under explicit bar: dead UUID grants nothing, no leak, onboarding continues.

- **LOW — declared shared-key lift ceiling confirmed.** Own candidate survives because pull uses its `attemptId`; shared `(tenantId, principalId)` tombstone does not survive `deleteOne` ([tenant-invitation.service.ts:1261](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:1261)). Result can admit dead binding, but concurrent candidate remains for reporting and deleted UUID resolves to nobody. Stronger Keycloak check refusal is reasonable; remote availability should not gate every authorization write.

- **Confirmed — `attemptId` is genuine identity.** Only production `$pull` uses exact attempt IDs ([tenant-invitation.service.ts:728](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:728)). Failed-delete and sweep paths share helper. Reconciler calls `revoke`/`status`, so introduces no alternate pull ([tenant-invitation-reconciler.service.ts:127](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation-reconciler.service.ts:127)). M10 now reddens solely on distinctness assertion at [tenant-invitation.service.spec.ts:995](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:995).

- **Mutation archive credible, with one precision caveat.** 29 entries, 29 RED, zero GREEN/errors/module-resolution failures; every transcript nonempty with suite/test summaries. `assertCommittedTree()` prevents reported tracked-file loss. Current lane worktree clean at `ce64c22d`. Caveat: M9 mutates pull to `{}`—remove everything—not “UUID alone” ([proofs.mjs:205](E:/vw/.review-scratch/l2inv-r8/proofs.mjs:205)). Run is real; label overstates that specific proof. Source review still confirms exact-ID closure.

- **LOW — round-7 API Gateway ruling is right as tree/config judgment.** Both suites directly import undeclared `express` ([main.spec.ts:1](E:/vw/review-l2-inv/services/api-gateway/src/main.spec.ts:1), [mobile-recording-export-proxy.service.spec.ts:1](E:/vw/review-l2-inv/services/api-gateway/src/api/mobile/mobile-recording-export-proxy.service.spec.ts:1)); package declares only transitive platform dependency and typings ([package.json:32](E:/vw/review-l2-inv/services/api-gateway/package.json:32)). Bare resolution fails. Thus `116/924` may describe transient local dependency layout, but is not reproducible from committed dependency contract. Not lane-blocking under stated bar.
