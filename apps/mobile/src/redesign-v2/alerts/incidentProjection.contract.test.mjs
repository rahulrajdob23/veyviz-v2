import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const { projectIncident } = loadServiceModule('../redesign-v2/alerts/incidentProjection.ts');
const names = { camera: new Map([['camera-1', 'Gate camera']]), site: new Map(), zone: new Map() };
// Exact fields emitted by services/alerts listIncidents; values are synthetic.
const ownerRow = { id: 'event-99', incidentId: 'group-1', cameraId: 'camera-1', summary: 'Restricted zone detected at the gate', type: 'ai_rule_restricted_presence', status: 'closed', severity: 'high', firstSeenAt: 1791943332000, lastSeenAt: 1791943932000, ts: 1791943932000, detectionCount: 93, latestImage: null };

test('owner incident fields produce a group title and first/last range without raw-event aliases', () => {
  const projected = projectIncident(ownerRow, names);
  assert.equal(projected.alert.id, 'group-1');
  assert.equal(projected.alert.title, 'Restricted zone presence');
  assert.deepEqual(Array.from(projected.originalDetails), [ownerRow.summary]);
  assert.equal(projected.alert.occurredAt, new Date(ownerRow.lastSeenAt).toISOString());
  assert.equal(projected.timeRange, `First seen: ${new Date(ownerRow.firstSeenAt).toLocaleString()} · Last seen: ${new Date(ownerRow.lastSeenAt).toLocaleString()}`);
  assert.equal(projected.evidenceUnknown, true);
  assert.equal(ownerRow.detectionCount, 93);
});

test('only declared representative media establishes available evidence; absence stays unknown', () => {
  const still = projectIncident({ ...ownerRow, latestImage: { sourceEventId: 'event-1', capturedAt: ownerRow.firstSeenAt, url: '/web-api/media/alerts/event-1/preview' } }, names);
  assert.equal(still.alert.hasPreview, true);
  assert.equal(still.evidenceUnknown, false);
  const clip = projectIncident({ ...ownerRow, alertRecordingUrl: '/web-api/media/alerts/event-99/clip' }, names);
  assert.equal(clip.alert.hasClip, true);
  assert.equal(clip.evidenceUnknown, false);
  assert.equal(projectIncident(ownerRow, names).evidenceUnknown, true);
});

test('missing or invalid fields retain honest fallbacks without using constituent-event times', () => {
  const projected = projectIncident({ id: 'group-1', summary: '{}', ruleName: 'Gate presence', firstSeenAt: -1, lastSeenAt: Infinity, sourceEvents: [{ id: 'event-1', ts: ownerRow.lastSeenAt }] }, names);
  assert.equal(projected.alert.title, 'Gate presence');
  assert.equal(projected.alert.occurredAt, null);
  assert.equal(projected.timeRange, 'First seen: Time unknown · Last seen: Time unknown');
  assert.equal(projectIncident({ id: 'group-1', type: ownerRow.type }, names).alert.title, 'Restricted zone presence');
  assert.equal(projectIncident({ id: 'group-1' }, names).alert.title, 'Something needs review');
});

test('known classification preserves distinct raw source strings and unknown rule titles keep their existing semantics', () => {
  const row = { ...ownerRow, summary: '  Custom owner summary  ', ruleName: 'North gate rule' };
  const projected = projectIncident(row, names);
  assert.deepEqual(Array.from(projected.originalDetails), [row.summary, row.ruleName]);
  assert.equal(row.detectionCount, 93);
  const unknown = projectIncident({ ...row, type: 'custom_owner_rule' }, names);
  assert.equal(unknown.alert.title, 'Alert type unavailable');
  assert.deepEqual(Array.from(unknown.originalDetails), [row.summary, row.ruleName]);
});

test('configured incident names remain exact and replay survives summary/title translation', () => {
  const row = { ...ownerRow, typeLabel: 'tenant_custom_1', summary: 'TEST REPLAY - gate validation' };
  const model = projectIncident(row, names);
  assert.equal(model.alert.title, 'TEST REPLAY — tenant_custom_1');
  assert.equal(model.alert.titleKey, undefined);
  assert.deepEqual(Array.from(model.originalDetails), [row.summary]);
});
