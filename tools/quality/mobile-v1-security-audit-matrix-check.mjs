#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function buildMobileV1SecurityAuditMatrixSteps() {
  return [
    {
      name: 'api-gateway mobile security, guard, audit, and resource-scope matrix',
      command:
        'pnpm --filter @veyviz/api-gateway exec jest ' +
        [
          'mobile-auth.controller.spec.ts',
          'mobile-auth.service.spec.ts',
          'mobile-core.controller.spec.ts',
          'mobile-security-matrix.spec.ts',
          'mobile-runtime-guard-matrix.spec.ts',
          'mobile-http-guard-matrix.spec.ts',
          'mobile-camera-groups.service.spec.ts',
          'mobile-dashboard-composer.service.spec.ts',
          'mobile-devices.controller.spec.ts',
          'mobile-devices.service.spec.ts',
          'mobile-operations.controller.spec.ts',
          'mobile-operations.service.spec.ts',
          'mobile-push-delivery-worker.service.spec.ts',
          'mobile-push-fanout.service.spec.ts',
          'mobile-push-provider-sender.spec.ts',
          'mobile-recording-exports.service.spec.ts',
          'mobile-recording-playback.service.spec.ts',
          'mobile-stream-token.service.spec.ts',
          'mobile-whep-proxy.service.spec.ts',
          'mobile-analytics-summary.service.spec.ts',
        ].join(' ') +
        ' --runInBand',
    },
  ];
}

function runStep(step) {
  console.log(`\n==> ${step.name}`);
  console.log(`$ ${step.command}`);
  const result = spawnSync(step.command, {
    cwd: repoRoot,
    env: process.env,
    shell: true,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`Step failed: ${step.name}`);
  }
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    for (const step of buildMobileV1SecurityAuditMatrixSteps()) {
      runStep(step);
    }
    console.log('mobile-v1-security-audit-matrix PASSED');
  } catch (error) {
    console.error(`mobile-v1-security-audit-matrix FAILED: ${error.message}`);
    process.exit(1);
  }
}
