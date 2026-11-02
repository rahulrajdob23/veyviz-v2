import assert from 'node:assert/strict';
import test from 'node:test';
import { planCatalogueEntrySchema } from './billing-entitlements';
import { MeasurementAIPlanCurrentProofSchema, MeasurementAIPlanCurrentRequestSchema } from './measurement-ai-plan-v1';

const included = { version: 1, tenantId: 'fixture-tenant', planId: 'fixture-plan', planRevision: 2,
  entitlementRevision: 3, status: 'eligible', reason: 'plan_includes_ai' };

test('the new plan AI field is an explicit optional boolean with no default or synthetic commercial decision', () => {
  const cameraHours = { kind: 'capped', hours: 0, window: { unit: 'month', count: 1 } };
  const entry = { planId: 'fixture-plan', catalogueRevision: 1, displayName: 'Schema fixture only',
    entitlements: { capabilities: [], cameraHours }, commercialTerms: { billingCadence: 'none', amountMinor: 0,
      currency: 'INR', gstInvoicing: { treatment: 'not_applicable', rateBasisPoints: 0, invoicePolicyRef: 'fixture-only' } },
    renewalFailurePolicy: { resolution: 'captured_for_later_billing_lifecycle_lane', gracePeriodHours: 0,
      degradationWindowHours: 0, degradedEntitlements: { capabilities: [], cameraHours } } };
  assert.equal(Object.prototype.hasOwnProperty.call(planCatalogueEntrySchema.parse(entry), 'aiIncluded'), false);
  for (const aiIncluded of [true, false]) assert.equal(planCatalogueEntrySchema.parse({ ...entry, aiIncluded }).aiIncluded, aiIncluded);
  for (const aiIncluded of ['true', 1, null]) assert.equal(planCatalogueEntrySchema.safeParse({ ...entry, aiIncluded }).success, false);
});

test('AI plan current proof distinguishes explicit included, excluded and unavailable metadata', () => {
  assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse(included).success, true);
  assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse({ ...included, status: 'ineligible', reason: 'plan_excludes_ai' }).success, true);
  assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse({ ...included, planId: null, planRevision: null, entitlementRevision: null,
    status: 'unavailable', reason: 'owner_unavailable' }).success, true);
});

test('AI plan positive proof requires bounded current plan and entitlement revisions and exact status reason', () => {
  for (const field of ['planRevision', 'entitlementRevision']) for (const value of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, null, '3'])
    assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse({ ...included, [field]: value }).success, false);
  for (const extra of [{ version: 2 }, { planId: null }, { planId: '' }, { reason: 'plan_excludes_ai' },
    { expiresAt: '2099-01-01T00:00:00Z' }, { cameraIds: ['camera'] }, { measurementEntitled: true }])
    assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse({ ...included, ...extra }).success, false);
});

test('AI plan request accepts only the exact canonical owner tenant slug and no caller proof', () => {
  assert.equal(MeasurementAIPlanCurrentRequestSchema.safeParse({ tenantId: 'fixture-tenant' }).success, true);
  for (const tenantId of [' Fixture-tenant', 'fixture-tenant ', 'FIXTURE-TENANT', '*', 'a'.repeat(64)])
    assert.equal(MeasurementAIPlanCurrentRequestSchema.safeParse({ tenantId }).success, false);
  assert.equal(MeasurementAIPlanCurrentRequestSchema.safeParse({ tenantId: 'fixture-tenant', proof: included }).success, false);
});
