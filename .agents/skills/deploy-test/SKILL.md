---
name: deploy-test
description: Use when the user asks to deploy, release, roll out, smoke test, validate a rollout, or deploy and test the Veyviz Hub stack on the local VM profile or the GCP VM.
---

# deploy-test

1. Read [`/AGENTS.md`](../../../AGENTS.md) first.
2. Use the repo's real deployment workflow, not generic Cloud Run or Kubernetes commands.

## Target selection
- Use the local VM profile when the user asks to test, verify, or smoke the stack without explicitly requesting a live deployment.
- Use the GCP VM production profile only when the user explicitly asks to deploy live, deploy to the VM, or verify `app.veyviz.com`.
- Scope `TARGET_SERVICES` to the smallest affected service set whenever possible.

## Local VM workflow
1. Run focused tests for the changed area first.
2. Use [`tools/release/deploy-verify.ps1`](../../../tools/release/deploy-verify.ps1) through:
   - `pnpm run release:docker:verify`
3. Use [`docs/local-end-to-end-product-test-runbook.md`](../../../docs/local-end-to-end-product-test-runbook.md) for any deeper local route or API sweep.

## GCP VM production workflow
1. Run focused local tests before deployment.
2. Transfer the code with:
   - `powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b`
3. Restart only the required services remotely with:
   - `cmd /c tmp\\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='...' ./vm-setup/start-stack.sh"`
4. Run post-deploy verification:
   - `node tools/quality/runtime-slo-security-check.mjs`
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`
5. If post-restart auth checks fail, treat Keycloak/web convergence as a first suspect before calling the rollout broken.

## Guardrails
- Never include `.env.vm` in a deployment unless the user explicitly asked to update deployed environment configuration.
- Never change Secret Manager, DNS, or VM provisioning as part of a normal app deploy unless the user explicitly asked for infra changes.
- Do not claim success until deployment and post-deploy verification both complete.
- Prefer exact repo files and commands over remembered instructions from chat history.
- Treat `veyviz-phase-3 / asia-south1-b / veyviz-hub-vm-b` as the live default target unless the user explicitly names a different project, zone, or VM.

## Report format
- Target environment
- Services deployed or restarted
- Commands run
- URLs verified
- Test results
- Residual risks or manual follow-up
