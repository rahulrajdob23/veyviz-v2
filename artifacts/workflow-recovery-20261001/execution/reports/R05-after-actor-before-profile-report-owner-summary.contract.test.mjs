import test from 'node:test';
import assert from 'node:assert/strict';
import { lprReportSummarySchema } from '../dist/report-owner-summary.js';

const evidence = { capturedAt: '2026-10-02T22:00:00.000Z', dataThrough: null,
  completeness: 'partial', basis: 'retained_owner_records', reason: 'Retention coverage is not established.' };
const original = {
  scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 100, to: 200 },
  policies: { ...evidence, completeness: 'complete', reason: null, attribution: 'tenant_wide', total: 0,
    byMode: { log_only: 0, monitor: 0, restrict: 0, auto_allow: 0, unknown: 0 } },
  visits: { ...evidence, total: 1 },
  decisions: { ...evidence, events: 3, distinctVisits: 1,
    byDecision: { denied_entry: 0, authorized_once: 0, authorized_by_manager: 0, false_read: 0, escalated: 0, resolved: 3, unknown: 0 } },
};
const current = { ...original, actors: { ...evidence, events: 3, distinctActors: 2, unknownActorEvents: 1 },
  policyHits: { ...evidence, completeness: 'unavailable', basis: 'historical_policy_evaluations_not_retained', reason: 'Immutable evaluated-policy history is absent.' } };

test('older LPR owner summaries remain valid without manufacturing actor or hit counts', () => {
  const parsed = lprReportSummarySchema.parse(original);
  assert.equal(parsed.actors, undefined); assert.equal(parsed.policyHits, undefined);
  assert.deepEqual(lprReportSummarySchema.parse(current).actors, current.actors);
});

test('actor counts reconcile with deduplicated decisions and never accept raw actor identities', () => {
  for (const actors of [ { ...current.actors, events: 4 }, { ...current.actors, unknownActorEvents: 4 },
    { ...current.actors, distinctActors: 3 }, { ...current.actors, principalIds: ['private-subject'] },
    { ...current.actors, distinctActors: -1 }, { ...current.actors, distinctActors: 0.5 } ]) {
    assert.throws(() => lprReportSummarySchema.parse({ ...current, actors }));
  }
});

test('unsupported historical policy-hit evidence carries a reason and cannot contain invented metrics', () => {
  for (const policyHits of [ { ...current.policyHits, completeness: 'complete' },
    { ...current.policyHits, reason: null }, { ...current.policyHits, total: 4 },
    { ...current.policyHits, dataThrough: '2026-10-02T21:00:00.000Z' } ]) {
    assert.throws(() => lprReportSummarySchema.parse({ ...current, policyHits }));
  }
});
