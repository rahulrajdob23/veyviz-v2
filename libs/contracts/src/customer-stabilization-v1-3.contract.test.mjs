import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DeliveryProofV2Schema,
  DeliveryProviderLifecycleEventSchema,
  NotificationRecipientReferenceSchema,
  ReportDeliveryStatusSchema,
  ResolvedNotificationRecipientSnapshotSchema,
  TopologyDisplayContextSchema,
  WatchlistMatchDecisionEvidenceSchema,
  WatchlistResolvedPolicySummarySchema,
} from '../dist/customer-stabilization-v1-3.js';
const at = '2026-07-21T10:00:00+05:30';
const recipient = {
  recipientId: 'r1',
  channel: 'email',
  label: 'Ops',
  maskedDestination: 'o***@example.com',
  resolvedAt: at,
};
const callback = {
  eventId: 'e1',
  tenantId: 't1',
  deliveryId: 'd1',
  state: 'delivered',
  occurredAt: at,
  authenticatedCallback: true,
  callbackKeyId: 'kid-1',
};
test('parses all eight strict contracts', () => {
  assert.equal(
    NotificationRecipientReferenceSchema.parse({
      recipientId: 'r1',
      channel: 'email',
      label: 'Ops',
    }).recipientId,
    'r1',
  );
  assert.equal(ResolvedNotificationRecipientSnapshotSchema.parse(recipient).recipientId, 'r1');
  assert.equal(
    WatchlistResolvedPolicySummarySchema.parse({
      tenantId: 't1',
      watchlistPersonId: 'p1',
      policyRevision: 'v1',
      recipientMode: 'inherit',
      notificationsEnabled: true,
      severities: ['high'],
      recipients: [recipient],
      resolvedAt: at,
    }).recipients.length,
    1,
  );
  assert.equal(
    TopologyDisplayContextSchema.parse({
      tenantId: 't1',
      cameraResourceId: 'c1',
      cameraName: 'Gate',
      siteId: 's1',
      siteName: 'KGF',
      completeness: 'complete',
    }).cameraName,
    'Gate',
  );
});
test('enforces normalized score and historical threshold', () => {
  const base = { tenantId: 't1', alertId: 'a1', watchlistPersonId: 'p1', decidedAt: at };
  assert.equal(
    WatchlistMatchDecisionEvidenceSchema.parse({
      ...base,
      score: 0.9,
      appliedThreshold: 0.6,
      thresholdRevision: 'v1',
      decision: 'accepted',
    }).decision,
    'accepted',
  );
  assert.throws(() =>
    WatchlistMatchDecisionEvidenceSchema.parse({
      ...base,
      score: 0.4,
      appliedThreshold: 0.6,
      thresholdRevision: 'v1',
      decision: 'accepted',
    }),
  );
  assert.throws(() =>
    WatchlistMatchDecisionEvidenceSchema.parse({
      ...base,
      score: 60,
      appliedThreshold: 0.6,
      thresholdRevision: 'v1',
      decision: 'accepted',
    }),
  );
  assert.throws(() =>
    WatchlistMatchDecisionEvidenceSchema.parse({ ...base, score: 0.7, decision: 'accepted' }),
  );
  assert.equal(
    WatchlistMatchDecisionEvidenceSchema.parse({
      ...base,
      score: 0.7,
      decision: 'indeterminate',
      reasonCode: 'threshold_unavailable',
    }).decision,
    'indeterminate',
  );
});
test('dry-run cannot claim provider lifecycle success', () => {
  assert.equal(
    DeliveryProviderLifecycleEventSchema.parse({
      eventId: 'e',
      tenantId: 't1',
      deliveryId: 'd1',
      state: 'test_mode',
      occurredAt: at,
      dryRun: true,
    }).state,
    'test_mode',
  );
  for (const state of ['submitted', 'accepted', 'delivered', 'read'])
    assert.throws(() =>
      DeliveryProviderLifecycleEventSchema.parse({
        eventId: 'e',
        tenantId: 't1',
        deliveryId: 'd1',
        state,
        occurredAt: at,
        dryRun: true,
      }),
    );
  assert.throws(() =>
    DeliveryProofV2Schema.parse({
      contractVersion: 'delivery.v2',
      tenantId: 't1',
      deliveryId: 'd1',
      channel: 'email',
      recipient,
      state: 'test_mode',
      dryRun: true,
      providerMessageId: 'fake',
    }),
  );
});
test('delivery requires authenticated matching callback', () => {
  assert.equal(
    DeliveryProofV2Schema.parse({
      contractVersion: 'delivery.v2',
      tenantId: 't1',
      deliveryId: 'd1',
      channel: 'email',
      recipient,
      state: 'delivered',
      callbackEvidence: callback,
    }).state,
    'delivered',
  );
  assert.throws(() =>
    DeliveryProofV2Schema.parse({
      contractVersion: 'delivery.v2',
      tenantId: 't1',
      deliveryId: 'd1',
      channel: 'email',
      recipient,
      state: 'delivered',
      callbackEvidence: { ...callback, authenticatedCallback: false },
    }),
  );
  const report = {
    reportDeliveryId: 'rd1',
    tenantId: 't1',
    recipient,
    createdAt: at,
    updatedAt: at,
  };
  assert.equal(ReportDeliveryStatusSchema.parse({ ...report, state: 'queued' }).state, 'queued');
  assert.throws(() => ReportDeliveryStatusSchema.parse({ ...report, state: 'delivered' }));
  assert.throws(() =>
    ReportDeliveryStatusSchema.parse({ ...report, state: 'submitted', dryRun: true }),
  );
});
