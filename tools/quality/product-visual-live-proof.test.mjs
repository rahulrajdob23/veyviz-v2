import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildVisualProofPlan, redactArtifact } from './product-visual-live-proof.mjs';

describe('product visual live proof contract', () => {
  it('builds a generic tenant visual proof plan without embedding credentials', () => {
    const plan = buildVisualProofPlan({
      baseURL: 'https://app.veyviz.com',
      outputDir: 'artifacts/live-war-room/run-1',
      tenants: [
        {
          tenantId: 'kgf-studio',
          label: 'KGF Studio',
          username: 'kgf@example.test',
          password: 'secret-a',
        },
        {
          tenantId: 'pukalakkatt-builders',
          label: 'Pukalakkatt Builders',
          username: 'pukalakkatt@example.test',
          password: 'secret-b',
        },
      ],
    });

    assert.equal(plan.baseURL, 'https://app.veyviz.com');
    assert.deepEqual(
      plan.tenants.map((tenant) => tenant.tenantId),
      ['kgf-studio', 'pukalakkatt-builders'],
    );
    assert.ok(plan.surfaces.some((surface) => surface.id === 'dashboard'));
    assert.ok(plan.surfaces.some((surface) => surface.id === 'alerts'));
    assert.ok(plan.surfaces.some((surface) => surface.id === 'recordings'));
    assert.ok(plan.surfaces.some((surface) => surface.id === 'operations-ledger'));
    assert.ok(plan.surfaces.every((surface) => surface.path.startsWith('/en/')));
    assert.equal(JSON.stringify(plan).includes('secret-a'), false);
    assert.equal(JSON.stringify(plan).includes('secret-b'), false);
  });

  it('redacts runtime secrets and keeps screenshot paths', () => {
    const artifact = redactArtifact({
      ok: true,
      tenants: [
        {
          tenantId: 'kgf-studio',
          username: 'kgf@example.test',
          password: 'secret-a',
          screenshots: ['artifacts/live-war-room/run-1/kgf-studio/dashboard.png'],
        },
      ],
    });

    const text = JSON.stringify(artifact);
    assert.equal(text.includes('secret-a'), false);
    assert.equal(text.includes('dashboard.png'), true);
  });
});
