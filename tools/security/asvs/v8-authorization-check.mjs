#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

function run(command) {
  const result = spawnSync(command, {
    cwd: process.cwd(),
    shell: true,
    encoding: 'utf8',
    env: process.env,
  });
  return {
    ok: result.status === 0,
    detail: result.status === 0 ? 'passed' : (result.stderr || result.stdout || '').trim(),
  };
}

function main() {
  const results = [];

  const guardResult = run(
    'pnpm --filter @veyviz/api-gateway test -- auth/permissions.guard.spec.ts',
  );
  results.push({
    name: 'permission-guard-enforcement',
    ok: guardResult.ok,
    detail:
      guardResult.detail ||
      'Permissions guard tests verify operation-level permission enforcement.',
  });

  const tenantIsolationResult = run(
    'pnpm --filter @veyviz/topology test -- services/tenant-isolation-upserts.spec.ts services/iam.authorization.scope.spec.ts',
  );
  results.push({
    name: 'tenant-and-scope-boundaries',
    ok: tenantIsolationResult.ok,
    detail:
      tenantIsolationResult.detail ||
      'Topology tenant and scope tests verify object-level and tenant-level authorization boundaries.',
  });

  const payload = {
    suite: 'asvs-v8-authorization',
    generatedAtUtc: new Date().toISOString(),
    results,
  };

  const failed = results.some((result) => !result.ok);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(payload, null, 2));
    process.exit(failed ? 1 : 0);
  }

  for (const result of results) {
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`);
  }
  if (failed) {
    process.exit(1);
  }
}

main();
