import test from 'node:test';
import assert from 'node:assert/strict';
import { SupervisionSaveV1Schema, SupervisionSaveRequestSchema, SupervisionReadRequestSchema, SupervisionListRequestSchema, PublicSupervisionListV1Schema, PublicSupervisionReadV1Schema, PublicSupervisionSaveV1Schema, SupervisionViewV1Schema, SupervisionListResponseV1Schema } from '../dist/supervision-configuration-v1.js';
const base = { configuration: { configId: 'config', name: 'North', siteId: 'site', cameras: [{ registryId: 'camera', geometryRevisionId: 'geometry' }], policyId: 'policy', workflowId: 'workflow' }, expectedRevision: 0, commandId: 'command' };
test('supervision draft rejects forged fields and duplicate cameras', () => {
 assert.equal(SupervisionSaveV1Schema.safeParse(base).success, true);
 assert.equal(SupervisionSaveV1Schema.safeParse({ ...base, actorId: 'forged' }).success, false);
 assert.equal(SupervisionSaveV1Schema.safeParse({ ...base, configuration: { ...base.configuration, cameras: [...base.configuration.cameras, ...base.configuration.cameras] } }).success, false);
 assert.equal(SupervisionSaveV1Schema.safeParse({ ...base, expectedRevision: -1 }).success, false);
});

test('internal commands require exact human actor and bounded current camera scope', () => {
 const scope = { tenantId: 'tenant', internalToken: 'token', actorId: 'staff', actorType: 'user', allowedCameraIds: ['camera'] };
 assert.equal(SupervisionListRequestSchema.safeParse({ ...scope, permissionId: 'topology.supervision.read' }).success, true);
 assert.equal(SupervisionReadRequestSchema.safeParse({ ...scope, permissionId: 'topology.supervision.read', configId: 'config' }).success, true);
 assert.equal(SupervisionSaveRequestSchema.safeParse({ ...scope, permissionId: 'topology.supervision.configure', body: base }).success, true);
 assert.equal(SupervisionSaveRequestSchema.safeParse({ ...scope, actorType: 'service', permissionId: 'topology.supervision.configure', body: base }).success, false);
 assert.equal(SupervisionListRequestSchema.safeParse({ ...scope, actorId: 'bad\nactor', permissionId: 'topology.supervision.read' }).success, false);
 assert.equal(SupervisionListRequestSchema.safeParse({ ...scope, allowedCameraIds: Array.from({ length: 501 }, (_, i) => String(i)), permissionId: 'topology.supervision.read' }).success, false);
 assert.equal(SupervisionReadRequestSchema.safeParse({ ...scope, permissionId: 'topology.supervision.read', configId: 'config', tenantOverride: 'foreign' }).success, false);
});

test('public supervision inputs cannot provide trusted authority fields', () => {
 assert.equal(PublicSupervisionListV1Schema.safeParse({}).success, true);
 assert.equal(PublicSupervisionReadV1Schema.safeParse({ configId: 'config' }).success, true);
 assert.equal(PublicSupervisionSaveV1Schema.safeParse(base).success, true);
 for (const candidate of [{ ...base, tenantId: 'foreign' }, { ...base, actorId: 'forged' }, { ...base, allowedCameraIds: ['foreign'] }]) assert.equal(PublicSupervisionSaveV1Schema.safeParse(candidate).success, false);
});

test('bounded pagination and draft-only owner response are strict', () => {
 assert.equal(PublicSupervisionListV1Schema.safeParse({ limit: 10, cursor: 'opaque' }).success, true);
 assert.equal(PublicSupervisionListV1Schema.safeParse({ limit: 11 }).success, false);
 const view = { configuration: base.configuration, revision: 1, state: 'draft', cameras: [{ registryId: 'camera', geometry: 'unavailable', observedAt: '2026-11-04T00:00:00.000Z' }], references: { policy: 'unverified', workflow: 'unverified' }, activation: 'unverified', runtimeAvailable: false };
 assert.equal(SupervisionViewV1Schema.safeParse(view).success, true);
 assert.equal(SupervisionViewV1Schema.safeParse({ ...view, state: 'active' }).success, false);
 assert.equal(SupervisionListResponseV1Schema.safeParse({ items: [view], nextCursor: null, runtimeAvailable: false }).success, true);
 assert.equal(SupervisionListResponseV1Schema.safeParse({ items: [view], nextCursor: 'cursor', runtimeAvailable: true }).success, false);
});
