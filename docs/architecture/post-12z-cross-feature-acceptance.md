# Post-12Z Cross-Feature Acceptance

Status: `pass`

This acceptance pass works from `origin/codex/full-architecture-integration` on branch `codex/post12z-stream2-cross-onboarding` and carries forward the passed 12Z production architecture gate. No live mutation was performed in this acceptance pass.

## Scope

- alerts -> recordings/media: alert metadata can reference private recording or media evidence without committing signed URLs, raw payloads, cookies, or storage state.
- analytics -> dashboard: dashboard reads remain owned by the analytics read-model path rather than cross-service database reads.
- LPR -> analytics/dashboard/operations-ledger: synthetic plate recognition is accepted through LPR visit, analytics summary, dashboard visibility, and operations-ledger context contracts.
- topology -> cameras/zones/sites: topology remains the source for camera, zone, site, and topology cursor identity.
- device identity -> runtime config: identity metadata and certificate lifecycle state feed runtime configuration without exposing key material.
- legal/audit -> admin governance: legal acceptance, admin RBAC, and audit evidence remain governance preconditions for protected product use.

## Evidence Boundary

The committed evidence is synthetic and non-customer. It references existing source tests and architecture proof artifacts instead of storing live tenant payloads or credential material.

- `secretValuesPrinted=false`
- `tokensPrinted=false`
- `cookiesPrinted=false`
- `storageStatesCommitted=false`
- `privateKeysCommitted=false`
- `rawPayloadsCommitted=false`
- `authDisabled=false`
- `tenantSemanticShortcutAdded=false`

## Validation

Run these source-side checks from this branch:

```powershell
node --test tools/architecture/check-post-12z-cross-feature-acceptance.test.mjs
node tools/architecture/check-post-12z-cross-feature-acceptance.mjs
node tools/architecture/check-phase-12z-final-architecture-gate.mjs
node tools/security/secret-hygiene-check.mjs
git diff --check
git diff --cached --check
```

The guarded live commands remain listed in the JSON artifact for an operator-backed run with environment credentials and mutation flags.
