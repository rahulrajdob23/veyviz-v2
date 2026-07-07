import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_DEPENDENCY_PROBES,
  buildDataPlaneDependencyProofPlan,
  evaluateProbeJson,
  evaluateProbeResponse,
  evaluateTenantProbeResponse,
} from './product-data-plane-dependency-proof.mjs';

describe('product data-plane dependency proof contract', () => {
  it('builds a generic tenant plan without serializing passwords', () => {
    const plan = buildDataPlaneDependencyProofPlan({
      baseURL: 'https://app.veyviz.com',
      outputDir: 'artifacts/live-war-room/run-1',
      tenants: [
        {
          tenantId: 'tenant-a',
          username: 'admin-a@example.test',
          password: 'secret-a',
        },
        {
          tenantId: 'tenant-b',
          username: 'admin-b@example.test',
          password: 'secret-b',
        },
      ],
    });

    assert.equal(plan.suite, 'product-data-plane-dependency-proof');
    assert.deepEqual(
      plan.tenants.map((tenant) => tenant.tenantId),
      ['tenant-a', 'tenant-b'],
    );
    assert.ok(plan.probes.some((probe) => probe.id === 'dashboard-snapshot'));
    assert.ok(plan.probes.some((probe) => probe.id === 'analytics-global-kpis'));
    assert.ok(plan.probes.some((probe) => probe.id === 'analytics-directory'));
    assert.ok(plan.probes.some((probe) => probe.id === 'analytics-lnpr-events'));
    assert.ok(plan.probes.some((probe) => probe.id === 'live-cameras'));
    assert.ok(plan.probes.some((probe) => probe.id === 'recordings-list'));
    assert.ok(plan.probes.some((probe) => probe.id === 'watchlist-list'));
    assert.ok(plan.probes.some((probe) => probe.id === 'forensics-searches'));
    assert.ok(plan.probes.some((probe) => probe.id === 'operations-ledger-rule-templates'));
    assert.ok(plan.probes.some((probe) => probe.id === 'operations-ledger-evidence-health'));
    assert.ok(plan.probes.some((probe) => probe.id === 'reports-summary'));
    assert.equal(
      plan.probes.find((probe) => probe.id === 'reports-summary')?.path,
      '/web-api/reports/recipients',
    );
    assert.equal(
      plan.probes.find((probe) => probe.id === 'forensics-searches')?.path,
      '/web-api/forensics/searches/acceptance-nonexistent-status',
    );
    assert.deepEqual(
      plan.probes.find((probe) => probe.id === 'forensics-searches')?.okStatuses,
      [200, 404],
    );
    assert.ok(plan.probes.some((probe) => probe.id === 'service-clients'));
    assert.ok(plan.probes.some((probe) => probe.id === 'webhook-policy'));
    assert.ok(plan.probes.some((probe) => probe.id === 'redis-publishers'));
    assert.ok(plan.probes.some((probe) => probe.id === 'devices-list'));
    assert.ok(
      plan.probes
        .filter((probe) => probe.id.startsWith('analytics-'))
        .every((probe) => probe.path.startsWith('/web-api/analytics/')),
    );
    assert.ok(
      plan.probes
        .filter((probe) =>
          [
            'live-cameras',
            'recordings-list',
            'watchlist-list',
            'forensics-searches',
            'operations-ledger-rule-templates',
            'operations-ledger-evidence-health',
            'reports-summary',
            'service-clients',
            'webhook-policy',
            'redis-publishers',
            'devices-list',
          ].includes(probe.id),
        )
        .every((probe) => probe.minStatusOnly === true),
    );
    assert.equal(JSON.stringify(plan).includes('secret-a'), false);
    assert.equal(JSON.stringify(plan).includes('secret-b'), false);
  });

  it('fails a dependency proof when Analytics counters remain empty', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'analytics-global-kpis');
    const evaluation = evaluateProbeJson(
      probe,
      {
        totalVisitors: 0,
        trueOccupancy: 0,
        densityStores: 0,
        densityCommon: 0,
      },
      '{}',
      [],
    );

    assert.equal(evaluation.ok, false);
    assert.equal(evaluation.positiveNumbers.total, 0);
  });

  it('passes a dependency proof only when counters move and other tenants stay absent', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'analytics-global-kpis');
    const evaluation = evaluateProbeJson(
      probe,
      {
        totalVisitors: 12,
        trueOccupancy: 3,
        densityCommon: 4,
      },
      '{"totalVisitors":12}',
      ['tenant-b'],
    );

    assert.equal(evaluation.ok, true);
    assert.equal(evaluation.positiveNumbers.total, 19);
  });

  it('unwraps web BFF data envelopes before evaluating positive counters', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'dashboard-snapshot');
    const evaluation = evaluateProbeJson(
      probe,
      {
        data: {
          peopleCount: 5,
          camerasOnline: 5,
        },
      },
      '{"data":{"peopleCount":5,"camerasOnline":5}}',
      [],
    );

    assert.equal(evaluation.ok, true);
    assert.equal(evaluation.positiveNumbers.total, 5);
  });

  it('preserves named BFF data arrays when evaluating array probes', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'analytics-lnpr-events');
    const evaluation = evaluateProbeJson(
      probe,
      {
        data: [{ plate: 'CAN0001' }],
      },
      '{"data":[{"plate":"CAN0001"}]}',
      [],
    );

    assert.equal(evaluation.ok, true);
    assert.equal(evaluation.arrayItems.total, 1);
  });

  it('accepts configured non-200 safe statuses for status-only probes', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'forensics-searches');
    const evaluation = evaluateProbeResponse(
      probe,
      {
        status: 404,
        json: { error: 'not found' },
        textDigest: 'digest',
      },
      [],
    );

    assert.equal(evaluation.ok, true);
    assert.equal(evaluation.status, 404);
  });

  it('accepts tenant-declared disabled probes only when the API denies access', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find(
      (entry) => entry.id === 'operations-ledger-rule-templates',
    );
    const tenant = {
      tenantId: 'tenant-b',
      disabledProbeIds: ['operations-ledger-rule-templates'],
    };

    const disabledEvaluation = evaluateTenantProbeResponse(
      probe,
      {
        status: 403,
        json: { error: 'forbidden' },
        textDigest: 'digest',
      },
      tenant,
      ['tenant-a'],
    );
    const visibleEvaluation = evaluateTenantProbeResponse(
      probe,
      {
        status: 200,
        json: [{ id: 'template-1' }],
        textDigest: 'digest',
      },
      tenant,
      ['tenant-a'],
    );

    assert.equal(disabledEvaluation.ok, true);
    assert.equal(disabledEvaluation.disabled, true);
    assert.equal(visibleEvaluation.ok, false);
    assert.equal(visibleEvaluation.disabled, true);
  });

  it('rejects a dependency proof when another tenant marker appears', () => {
    const probe = DEFAULT_DEPENDENCY_PROBES.find((entry) => entry.id === 'analytics-directory');
    const evaluation = evaluateProbeJson(
      probe,
      {
        perimeters: [{ id: 'perimeter-1' }],
      },
      '{"perimeters":[{"id":"perimeter-1","tenantId":"tenant-b"}]}',
      ['tenant-b'],
    );

    assert.equal(evaluation.ok, false);
    assert.deepEqual(evaluation.otherTenantMarkers, ['tenant-b']);
  });
});
