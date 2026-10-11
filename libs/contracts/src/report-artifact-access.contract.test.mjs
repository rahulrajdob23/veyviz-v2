import test from 'node:test';
import assert from 'node:assert/strict';
import {reportArtifactReadRequestSchema, reportArtifactMetadataSchema, reportArtifactAccessScopeSchema,
  reportArtifactReadResponseSchema, reportArtifactHistoryQuerySchema, reportArtifactHistoryRequestSchema,
  MAX_REPORT_ARTIFACT_BYTES} from '../dist/report-artifact-access.js';

test('artifact access contract admits only bounded owner authority and private-free metadata', () => {
  const input = {tenantId: 'tenant-a', reportRunId: 'run-a', allowedCameraIds: ['registry-a'], includeBytes: true};
  assert.deepEqual(reportArtifactReadRequestSchema.parse(input), input);
  for (const added of [{site: 'site-a'}, {bucket: 'private'}, {generation: '1'}])
    assert.throws(() => reportArtifactReadRequestSchema.parse({...input, ...added}));
  assert.throws(() => reportArtifactReadRequestSchema.parse({...input, allowedCameraIds: ['registry-a', 'registry-a']}));
  for (const siteId of ['all', '']) assert.throws(() => reportArtifactAccessScopeSchema.parse({
    basis: 'topology_owner_v1', tenantId: 'tenant-a', siteId, cameraIds: ['registry-a']}));
  const metadata = {reportId: 'run-a', filename: 'original.pdf', contentType: 'application/pdf', version: 'a'.repeat(64),
    sizeBytes: 12, generatedAt: '2026-10-02T00:00:00.000Z'};
  assert.deepEqual(reportArtifactMetadataSchema.parse(metadata), metadata);
  assert.throws(() => reportArtifactMetadataSchema.parse({...metadata, objectKey: 'private'}));
  assert.throws(() => reportArtifactMetadataSchema.parse({...metadata, filename: 'x\r\nInjected'}));
  assert.throws(() => reportArtifactReadResponseSchema.parse({...metadata, sizeBytes: MAX_REPORT_ARTIFACT_BYTES + 1}));
  assert.throws(() => reportArtifactReadResponseSchema.parse({...metadata, bytesBase64: 'invalid!'}));
});

test('history accepts logical site selection without accepting caller camera authority or storage locators', () => {
  for (const site of ['site-a', 'all']) {
    assert.deepEqual(reportArtifactHistoryQuerySchema.parse({site}), {site});
    assert.deepEqual(reportArtifactHistoryRequestSchema.parse({tenantId: 'tenant-a', allowedCameraIds: ['registry-a'], site}),
      {tenantId: 'tenant-a', allowedCameraIds: ['registry-a'], site});
  }
  for (const query of [{site: 'site/path'}, {site: ''}, {site: 'x'.repeat(257)},
    {site: 'site-a', allowedCameraIds: ['registry-a']}, {site: 'site-a', objectKey: 'private'}]) {
    assert.throws(() => reportArtifactHistoryQuerySchema.parse(query));
  }
  assert.throws(() => reportArtifactHistoryRequestSchema.parse({tenantId: 'tenant-a', allowedCameraIds: ['registry-a'], objectKey: 'private'}));
  const metadata = {reportId: 'run-a', filename: 'original.pdf', contentType: 'application/pdf', version: 'a'.repeat(64),
    sizeBytes: 12, generatedAt: '2026-10-02T00:00:00.000Z', siteId: 'site-a', siteName: 'Community A'};
  assert.deepEqual(reportArtifactMetadataSchema.parse(metadata), metadata);
  assert.throws(() => reportArtifactMetadataSchema.parse({...metadata, siteName: 'x'.repeat(257)}));
});
