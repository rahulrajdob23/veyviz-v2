import test from 'node:test';
import assert from 'node:assert/strict';
import { lprReportSummarySchema, watchlistReportSummarySchema } from '../dist/report-owner-summary.js';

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

test('retained first-processing policy observations reconcile without claiming complete event-time history or exposing identities', () => {
  const policyHits = { ...evidence, basis:'first_commit_retained_policy_observations',
    total:6,evaluated:5,matched:4,noMatch:1,unknown:1,byMode:{log_only:1,monitor:1,restrict:1,auto_allow:1},
    evaluatedFrom:'2026-10-03T00:00:00.000Z',evaluatedThrough:'2026-10-03T00:01:00.000Z' };
  assert.deepEqual(lprReportSummarySchema.parse({...original,policyHits}).policyHits,policyHits);
  for(const invalid of [{...policyHits,total:7},{...policyHits,evaluated:4},{...policyHits,unknown:-1},
    {...policyHits,byMode:{...policyHits.byMode,monitor:2}},{...policyHits,completeness:'complete'},
    {...policyHits,evaluatedFrom:'2026-10-03T00:02:00.000Z'},{...policyHits,policyIds:['private-policy']},
    {...policyHits,recognitionIds:['private-recognition']},{...policyHits,dataThrough:evidence.capturedAt},
    {...policyHits,matched:0,noMatch:0,evaluated:0,unknown:6,byMode:{log_only:0,monitor:0,restrict:0,auto_allow:0}}]) {
    assert.throws(()=>lprReportSummarySchema.parse({...original,policyHits:invalid}));
  }
});

const matchCounts = { matched: 1, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 };
const watchlist = { scope: original.scope, coverage: 'retained_owner_records', counts: matchCounts,
  profiles: { ...evidence, attribution: 'tenant_wide', total: 3 }, matches: { ...evidence, counts: matchCounts } };
const profileChanges = { ...evidence, basis: 'retained_profile_sync_events', attribution: 'tenant_wide',
  reason: 'Retained tenant-wide synchronization events only; stream trimming and projection gaps prevent complete profile mutation history. Upserts combine creates and updates.', total: 4, upserted: 4, deleted: 0 };

test('profile synchronization evidence is optional and retained partial counts reconcile', () => {
  assert.equal(watchlistReportSummarySchema.parse(watchlist).profileChanges, undefined);
  assert.deepEqual(watchlistReportSummarySchema.parse({ ...watchlist, profileChanges }).profileChanges, profileChanges);
  assert.equal(watchlistReportSummarySchema.parse({ ...watchlist, profileChanges: { ...profileChanges, total: 0, upserted: 0 } }).profileChanges.completeness, 'partial');
});

test('profile synchronization evidence cannot claim complete history, site attribution or expose raw identity', () => {
  for (const changes of [ { ...profileChanges, total: 5 }, { ...profileChanges, completeness: 'complete' },
    { ...profileChanges, attribution: 'site_wide' }, { ...profileChanges, personIds: ['private-profile'] },
    { ...profileChanges, eventIds: ['private-event'] }, { ...profileChanges, created: 2, updated: 2 },
    { ...profileChanges, dataThrough: evidence.capturedAt }, { ...profileChanges, reason: null } ]) {
    assert.throws(() => watchlistReportSummarySchema.parse({ ...watchlist, profileChanges: changes }));
  }
});

test('unavailable profile synchronization evidence contains metadata only', () => {
  const { total, upserted, deleted, ...metadata } = profileChanges;
  const unavailable = { ...metadata, completeness: 'unavailable' };
  assert.equal(watchlistReportSummarySchema.parse({ ...watchlist, profileChanges: unavailable }).profileChanges.completeness, 'unavailable');
  assert.throws(() => watchlistReportSummarySchema.parse({ ...watchlist, profileChanges: { ...profileChanges, completeness: 'unavailable' } }));
  assert.throws(() => watchlistReportSummarySchema.parse({ ...watchlist, profileChanges: { ...unavailable, total: 0, upserted: 0, deleted: 0 } }));
});
