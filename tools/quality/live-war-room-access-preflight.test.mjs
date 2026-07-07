import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAccessPreflightReport } from './live-war-room-access-preflight.mjs';

test('summarizes live war-room blockers without exposing proof credentials', async () => {
  const commands = [];
  const report = await buildAccessPreflightReport({
    env: {
      VEYVIZ_VISUAL_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf@example.test',
          password: 'secret-a',
        },
        {
          tenantId: 'pukalakkatt-builders',
          username: 'pukalakkatt@example.test',
          password: 'secret-b',
        },
      ]),
      VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf-api@example.test',
          password: 'secret-c',
        },
        {
          tenantId: 'pukalakkatt-builders',
          username: 'pukalakkatt-api@example.test',
          password: 'secret-d',
        },
      ]),
    },
    runCommand: async (command, args) => {
      commands.push([command, ...args].join(' '));
      if (command === 'gcloud' && args.includes('billing')) {
        return {
          status: 0,
          stdout: JSON.stringify({ billingEnabled: true }),
          stderr: '',
        };
      }
      if (command === 'gcloud' && args.includes('container')) {
        return {
          status: 1,
          stdout: '',
          stderr: 'This API method requires billing to be enabled',
        };
      }
      if (command === 'helm') {
        return {
          status: 1,
          stdout: '',
          stderr: 'kubernetes cluster unreachable',
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
    fetchStatus: async (url) => {
      if (url.endsWith('/api/healthz')) return 200;
      if (url.endsWith('/login')) return 200;
      return 404;
    },
  });

  assert.equal(report.ok, false);
  assert.equal(report.checks.billingMetadata.ok, true);
  assert.equal(report.checks.containerApi.ok, false);
  assert.equal(report.checks.helmReachability.ok, false);
  assert.equal(report.checks.publicRuntimeSmoke.ok, true);
  assert.equal(report.checks.visualProofMatrix.ok, true);
  assert.equal(report.checks.dataPlaneProofMatrix.ok, true);
  assert.deepEqual(report.checks.visualProofMatrix.tenants, ['kgf-studio', 'pukalakkatt-builders']);
  assert.deepEqual(report.checks.dataPlaneProofMatrix.tenants, [
    'kgf-studio',
    'pukalakkatt-builders',
  ]);
  assert.equal(JSON.stringify(report).includes('secret-a'), false);
  assert.equal(JSON.stringify(report).includes('secret-b'), false);
  assert.equal(JSON.stringify(report).includes('secret-c'), false);
  assert.equal(JSON.stringify(report).includes('secret-d'), false);
  assert.ok(commands.some((entry) => entry.includes('gcloud billing projects describe')));
  assert.ok(commands.some((entry) => entry.includes('helm list')));
});

test('requires at least two tenants for multi-tenant visual proof readiness', async () => {
  const report = await buildAccessPreflightReport({
    env: {
      VEYVIZ_VISUAL_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf@example.test',
          password: 'secret-a',
        },
      ]),
    },
    runCommand: async () => ({ status: 0, stdout: '{}', stderr: '' }),
    fetchStatus: async () => 200,
  });

  assert.equal(report.ok, false);
  assert.equal(report.checks.visualProofMatrix.ok, false);
  assert.match(report.checks.visualProofMatrix.detail, /at least two tenants/i);
});

test('requires at least two tenants for multi-tenant data-plane proof readiness', async () => {
  const report = await buildAccessPreflightReport({
    env: {
      VEYVIZ_VISUAL_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf@example.test',
          password: 'secret-a',
        },
        {
          tenantId: 'pukalakkatt-builders',
          username: 'pukalakkatt@example.test',
          password: 'secret-b',
        },
      ]),
      VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf-api@example.test',
          password: 'secret-c',
        },
      ]),
    },
    runCommand: async () => ({ status: 0, stdout: '{"billingEnabled":true}', stderr: '' }),
    fetchStatus: async () => 200,
  });

  assert.equal(report.ok, false);
  assert.equal(report.checks.dataPlaneProofMatrix.ok, false);
  assert.match(report.checks.dataPlaneProofMatrix.detail, /at least two tenants/i);
  assert.equal(JSON.stringify(report).includes('secret-c'), false);
});

test('treats the public login redirect as reachable runtime smoke', async () => {
  const report = await buildAccessPreflightReport({
    env: {
      VEYVIZ_VISUAL_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf@example.test',
          password: 'secret-a',
        },
        {
          tenantId: 'pukalakkatt-builders',
          username: 'pukalakkatt@example.test',
          password: 'secret-b',
        },
      ]),
      VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON: JSON.stringify([
        {
          tenantId: 'kgf-studio',
          username: 'kgf-api@example.test',
          password: 'secret-c',
        },
        {
          tenantId: 'pukalakkatt-builders',
          username: 'pukalakkatt-api@example.test',
          password: 'secret-d',
        },
      ]),
    },
    runCommand: async () => ({ status: 0, stdout: '{"billingEnabled":true}', stderr: '' }),
    fetchStatus: async (url) => (url.endsWith('/login') ? 307 : 200),
  });

  assert.equal(report.checks.publicRuntimeSmoke.ok, true);
  assert.match(report.checks.publicRuntimeSmoke.detail, /login=307/);
});
